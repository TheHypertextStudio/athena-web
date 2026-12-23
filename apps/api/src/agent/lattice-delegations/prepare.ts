/**
 * Durable preparation of Lattice assignment sessions and delegations before relay dispatch.
 *
 * @module
 */
import {
  agentDelegation,
  agentSession,
  athenaAssignment,
  db,
  genId,
  sessionActivity,
} from '@docket/db';
import { and, eq, or } from 'drizzle-orm';

import type { LatticeConnectionRow } from '../../routes/lattice-connection';
import type { AthenaAssignmentRow } from '../assignments';
import { storeReplyKey } from './keys';
import {
  DELEGATION_DEADLINE_MS,
  type LatticeDelegationDependencies,
  type LatticeTransaction,
} from './types';

/** Inputs required to prepare a durable Lattice delegation for an Athena assignment. */
export interface PrepareLatticeAssignmentInput {
  readonly assignment: AthenaAssignmentRow;
  readonly actorId: string;
  readonly prompt: string;
  readonly externalRunRef: string;
  readonly connection: LatticeConnectionRow;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

interface PreparedDelegationTxInput {
  readonly tx: LatticeTransaction;
  readonly assignment: AthenaAssignmentRow;
  readonly actorId: string;
  readonly prompt: string;
  readonly externalRunRef: string;
  readonly connection: LatticeConnectionRow;
  readonly runtimeId: string;
  readonly delegationId: string;
  readonly workId: string;
  readonly logicalSubmissionId: string;
  readonly replyKeyCiphertext: string;
  readonly now: Date;
  readonly deadlineAt: Date;
}

async function findExistingPreparedSession(
  tx: LatticeTransaction,
  assignment: AthenaAssignmentRow,
): Promise<string | null> {
  const [lockedAssignment] = await tx
    .select({ id: athenaAssignment.id })
    .from(athenaAssignment)
    .where(
      and(
        eq(athenaAssignment.id, assignment.id),
        eq(athenaAssignment.ownerUserId, assignment.ownerUserId),
      ),
    )
    .for('update')
    .limit(1);
  /* v8 ignore next -- @preserve defensive: the row is locked for update in this transaction */
  if (!lockedAssignment) throw new Error('Athena assignment is no longer available');

  const [existing] = await tx
    .select({ sessionId: agentDelegation.sessionId })
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.assignmentId, assignment.id),
        eq(agentDelegation.ownerUserId, assignment.ownerUserId),
        or(
          eq(agentDelegation.status, 'prepared'),
          eq(agentDelegation.status, 'submitted'),
          eq(agentDelegation.status, 'proposed'),
        ),
      ),
    )
    .limit(1);
  return existing?.sessionId ?? null;
}

async function createPreparedDelegationInTx(input: PreparedDelegationTxInput): Promise<string> {
  const { tx, assignment, connection } = input;
  const existingSessionId = await findExistingPreparedSession(tx, assignment);
  if (existingSessionId) return existingSessionId;

  const taskId = assignment.entityType === 'task' ? assignment.entityId : null;
  const [session] = await tx
    .insert(agentSession)
    .values({
      executorKind: 'athena',
      ownerUserId: assignment.ownerUserId,
      contextOrganizationId: assignment.organizationId,
      taskId,
      trigger: 'assignment',
      executionSurface: 'lattice',
      status: 'pending',
      initiatorId: input.actorId,
      externalRunRef: input.externalRunRef,
      currentStep: 'Waiting to submit to the selected Lattice runtime',
      currentStepAt: input.now,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!session) throw new Error('Lattice assignment session insert returned no row');

  await tx.insert(sessionActivity).values({
    sessionId: session.id,
    organizationId: null,
    type: 'response',
    body: { text: input.prompt, author: 'user', assignmentId: assignment.id },
  });
  await tx.insert(agentDelegation).values({
    id: input.delegationId,
    ownerUserId: assignment.ownerUserId,
    organizationId: assignment.organizationId,
    assignmentId: assignment.id,
    sessionId: session.id,
    taskId,
    connectionId: connection.id,
    runtimeId: input.runtimeId,
    // Kept from the start, so work that never left Docket can still name the device it was for.
    runtimeName: connection.deviceName,
    logicalSubmissionId: input.logicalSubmissionId,
    workId: input.workId,
    replyKeyCiphertext: input.replyKeyCiphertext,
    latticeAccountId: connection.accountId,
    status: 'prepared',
    nextPollAt: input.now,
    deadlineAt: input.deadlineAt,
  });
  await tx
    .update(athenaAssignment)
    .set({ activeSessionId: session.id, pausedReason: null })
    .where(
      and(
        eq(athenaAssignment.id, assignment.id),
        eq(athenaAssignment.ownerUserId, assignment.ownerUserId),
      ),
    );
  return session.id;
}

/**
 * Create the Docket session and prepared delegation before any relay request can leave Docket.
 */
export async function prepareLatticeAssignment(
  input: PrepareLatticeAssignmentInput,
): Promise<string> {
  const { connection, now, deps } = input;
  if (!connection.enabled || !connection.deviceId) {
    throw new Error('an enabled Lattice connection with a selected runtime is required');
  }
  const runtimeId = connection.deviceId;
  const delegationId = genId();
  const workId = `work_${genId()}`;
  const logicalSubmissionId = `athena:${delegationId}`;
  const replyKey = await deps.generateReplyKey(`docket-reply-${workId}`);
  const replyKeyCiphertext = storeReplyKey(replyKey);
  const deadlineAt = new Date(now.getTime() + DELEGATION_DEADLINE_MS);

  return await db.transaction(async (tx) =>
    createPreparedDelegationInTx({
      tx,
      assignment: input.assignment,
      actorId: input.actorId,
      prompt: input.prompt,
      externalRunRef: input.externalRunRef,
      connection,
      runtimeId,
      delegationId,
      workId,
      logicalSubmissionId,
      replyKeyCiphertext,
      now,
      deadlineAt,
    }),
  );
}
