/**
 * Returned Lattice proposal creation, local approval reconciliation, and result acknowledgement.
 *
 * @module
 */
import { agentDelegation, agentSession, db, genId, sessionActivity } from '@docket/db';
import { and, asc, eq, isNull } from 'drizzle-orm';

import { finishOpenSessionExecutions } from '../../time/agent-execution';
import { failureMessage } from '../lattice-failure-copy';
import { latticeResultReceipt } from '../lattice-result-receipt';
import { authorizeDelegation } from './authorization';
import { settledAs, settleFailure, settleFailureInTransaction } from './settlement';
import {
  MAX_POLL_BATCH,
  TRANSIENT_RETRY_MS,
  type AssignmentRow,
  type ConnectionRow,
  type DelegationRow,
  type LatticeDelegationDependencies,
  type LatticeTransaction,
} from './types';

/** Parameters for converting a completed Lattice result into a reviewable Docket proposal. */
export interface ProposeResultInput {
  readonly row: DelegationRow;
  readonly payload: unknown;
  readonly relayCursor: string;
  readonly now: Date;
}

interface DecidedProposalRow {
  readonly delegationId: string;
  readonly sessionId: string;
  readonly approvalStatus: string | null;
  readonly body: unknown;
}

interface InsertProposalActivityInput {
  readonly tx: LatticeTransaction;
  readonly row: DelegationRow;
  readonly assignment: AssignmentRow;
  readonly connection: ConnectionRow;
  readonly report: string;
}

function proposalExecutionFailed(body: unknown): boolean {
  if (!body || typeof body !== 'object') return false;
  const action = (body as Record<string, unknown>)['action'];
  if (!action || typeof action !== 'object') return false;
  const result = (action as Record<string, unknown>)['result'];
  return Boolean(
    result && typeof result === 'object' && (result as Record<string, unknown>)['isError'] === true,
  );
}

/** Undecided outcomes that close a Lattice delegation without applying its result. */
const UNAPPLIED_STEP: Readonly<Record<string, string>> = {
  rejected: 'The Lattice result was rejected',
  superseded: 'A newer Athena run on this task replaced the Lattice result',
  expired: 'The Lattice result expired after 14 days without a decision',
};

function buildReconcileUpdates(approvalStatus: string | null, executionFailed: boolean, now: Date) {
  const unappliedStep = approvalStatus === null ? undefined : UNAPPLIED_STEP[approvalStatus];
  if (unappliedStep !== undefined) {
    return {
      delegation: {
        status: 'canceled' as const,
        replyKeyCiphertext: null,
        returnedActivityId: null,
        nextPollAt: now,
        settledAt: now,
      },
      session: {
        status: 'canceled' as const,
        currentStep: unappliedStep,
        currentStepAt: now,
        endedAt: now,
      },
    };
  }
  if (executionFailed) {
    return {
      delegation: {
        status: 'failed' as const,
        failureCode: 'task_comment_failed',
        replyKeyCiphertext: null,
        returnedActivityId: null,
        nextPollAt: now,
        settledAt: now,
      },
      session: {
        status: 'failed' as const,
        currentStep: failureMessage('task_comment_failed'),
        currentStepAt: now,
        endedAt: now,
      },
    };
  }
  return {
    delegation: {
      status: 'completed' as const,
      failureCode: null,
      replyKeyCiphertext: null,
      nextPollAt: now,
      settledAt: now,
    },
    session: {
      status: 'completed' as const,
      currentStep: 'The Lattice result was added to the assigned task',
      currentStepAt: now,
      endedAt: now,
    },
  };
}

async function reconcileOneProposal(row: DecidedProposalRow, now: Date): Promise<void> {
  const status = row.approvalStatus ?? '';
  if (!['applied', 'failed', 'rejected', 'superseded', 'expired'].includes(status)) return;
  const executionFailed =
    ['applied', 'failed'].includes(status) && proposalExecutionFailed(row.body);
  const updates = buildReconcileUpdates(row.approvalStatus, executionFailed, now);

  const settled = await db.transaction(async (tx) => {
    const [claimed] = await tx
      .update(agentDelegation)
      .set(updates.delegation)
      .where(and(eq(agentDelegation.id, row.delegationId), eq(agentDelegation.status, 'proposed')))
      .returning({ id: agentDelegation.id });
    /* v8 ignore next -- @preserve defensive: another pass settled this decided proposal first */
    if (!claimed) return false;
    await tx.update(agentSession).set(updates.session).where(eq(agentSession.id, row.sessionId));
    return true;
  });
  if (settled) await finishOpenSessionExecutions([row.sessionId]);
}

/** Settle locally decided proposals outside Athena's conversational turn handler. */
export async function reconcileDecidedProposals(now: Date): Promise<void> {
  const decided = await db
    .select({
      delegationId: agentDelegation.id,
      sessionId: agentDelegation.sessionId,
      approvalStatus: sessionActivity.approvalStatus,
      body: sessionActivity.body,
    })
    .from(agentDelegation)
    .innerJoin(sessionActivity, eq(agentDelegation.returnedActivityId, sessionActivity.id))
    .where(eq(agentDelegation.status, 'proposed'))
    .orderBy(asc(agentDelegation.createdAt))
    .limit(MAX_POLL_BATCH);

  for (const row of decided) {
    await reconcileOneProposal(row, now);
  }
}

function outputText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const value = (payload as Record<string, unknown>)['outputText'];
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null;
}

async function insertProposalActivity(input: InsertProposalActivityInput): Promise<string> {
  const { tx, row, assignment, connection, report } = input;
  const [activity] = await tx
    .insert(sessionActivity)
    .values({
      sessionId: row.sessionId,
      organizationId: row.organizationId,
      type: 'action',
      approvalStatus: 'proposed',
      proposalGroupId: genId(),
      body: {
        lattice: {
          delegationId: row.id,
          logicalSubmissionId: row.logicalSubmissionId,
          workId: row.workId,
          runtimeId: row.runtimeId,
          runtimeName: connection.deviceName ?? row.runtimeId,
          outcome: 'completed',
        },
        action: {
          kind: 'comment',
          summary: `Post Athena's Lattice result on the assigned ${assignment.entityType}`,
          toolCall: {
            connection: 'docket',
            tool: 'comment',
            input: {
              orgId: row.organizationId,
              subjectType: assignment.entityType,
              subjectId: assignment.entityId,
              body: report,
            },
            toolUseId: `lattice:${row.workId}:result`,
          },
          mode: 'proposal',
        },
      },
    })
    .returning({ id: sessionActivity.id });
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!activity) throw new Error('Lattice proposal insert returned no row');
  return activity.id;
}

interface CompletedTerminalOutcome {
  readonly outcome: 'completed';
  readonly payload: unknown;
}

interface ProposeResultInTxInput {
  readonly tx: LatticeTransaction;
  readonly row: DelegationRow;
  readonly report: string;
  readonly terminalOutcome: CompletedTerminalOutcome;
  readonly relayCursor: string;
  readonly now: Date;
}

async function proposeResultInTx(
  input: ProposeResultInTxInput,
): Promise<'proposed' | 'failed' | 'skipped'> {
  const { tx, row, report, terminalOutcome, relayCursor, now } = input;
  const [claimable] = await tx
    .select({ id: agentDelegation.id })
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.id, row.id),
        eq(agentDelegation.status, 'submitted'),
        isNull(agentDelegation.cancellationRequestedAt),
      ),
    )
    .for('update')
    .limit(1);
  /* v8 ignore next -- @preserve defensive: the row is locked for update immediately above */
  if (!claimable) return 'skipped';
  const authorization = await authorizeDelegation(row, tx);
  if (!authorization.authorized) {
    return settledAs(
      await settleFailureInTransaction({
        tx,
        delegationId: row.id,
        sessionId: row.sessionId,
        code: authorization.failureCode,
        workState: 'completed',
        now,
        terminalOutcome,
        relayCursor,
      }),
      'failed',
    );
  }
  const { assignment, connection } = authorization.context;
  const activityId = await insertProposalActivity({ tx, row, assignment, connection, report });
  const [claimed] = await tx
    .update(agentDelegation)
    .set({
      status: 'proposed',
      workState: 'completed',
      relayCursor,
      nextPollAt: null,
      ...latticeResultReceipt(terminalOutcome, now),
      failureCode: null,
      returnedActivityId: activityId,
    })
    .where(
      and(
        eq(agentDelegation.id, row.id),
        eq(agentDelegation.status, 'submitted'),
        isNull(agentDelegation.cancellationRequestedAt),
      ),
    )
    .returning({ id: agentDelegation.id });
  /* v8 ignore next -- @preserve defensive: the row is locked above until this update */
  if (!claimed) throw new Error('Lattice delegation proposal claim returned no row');
  await tx
    .update(agentSession)
    .set({
      status: 'awaiting_approval',
      currentStep: 'Waiting for you to review the Lattice result',
      currentStepAt: now,
    })
    .where(eq(agentSession.id, row.sessionId));
  return 'proposed' as const;
}

/** Persist a completed Lattice output as an approval proposal and pause the session for review. */
export async function proposeResult(
  input: ProposeResultInput,
): Promise<'proposed' | 'failed' | 'skipped'> {
  const { row, payload, relayCursor, now } = input;
  const terminalOutcome = { outcome: 'completed', payload } as const;
  const report = outputText(payload);
  if (!report) {
    return settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'result_invalid',
        workState: 'completed',
        now,
        terminalOutcome,
        relayCursor,
      }),
      'failed',
    );
  }

  const outcome = await db.transaction(async (tx) =>
    proposeResultInTx({ tx, row, report, terminalOutcome, relayCursor, now }),
  );
  // A proposed or failed result ends the agent's run, so its Time Ledger execution closes here.
  if (outcome !== 'skipped') await finishOpenSessionExecutions([row.sessionId]);
  return outcome;
}

/** Acknowledge a persisted terminal relay result back to Lovelace Lattice. */
export async function acknowledgeStoredResult(
  row: DelegationRow,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<boolean> {
  const initialAuthorization = await authorizeDelegation(row);
  if (!initialAuthorization.authorized) {
    await db
      .update(agentDelegation)
      .set({ nextPollAt: new Date(now.getTime() + TRANSIENT_RETRY_MS) })
      .where(and(eq(agentDelegation.id, row.id), isNull(agentDelegation.resultAcknowledgedAt)));
    return false;
  }
  const finalAuthorization = await authorizeDelegation(row);
  /* v8 ignore next -- @preserve defensive: the account cannot change between two reads in the same pass */
  if (
    !finalAuthorization.authorized ||
    finalAuthorization.context.connection.accountId !==
      initialAuthorization.context.connection.accountId
  ) {
    return false;
  }

  try {
    const accepted = await deps.acknowledgeResult(
      finalAuthorization.context.connection,
      row.workId,
    );
    const acknowledgedAt = new Date(accepted.acknowledgedAt);
    /* v8 ignore next -- @preserve defensive: the relay contract returns an ISO time with every acknowledgement */
    if (Number.isNaN(acknowledgedAt.getTime())) {
      throw new Error('relay returned an invalid result acknowledgement time');
    }
    const [updated] = await db
      .update(agentDelegation)
      .set({ resultAcknowledgedAt: acknowledgedAt, nextPollAt: null })
      .where(and(eq(agentDelegation.id, row.id), isNull(agentDelegation.resultAcknowledgedAt)))
      .returning({ id: agentDelegation.id });
    return Boolean(updated);
  } catch {
    await db
      .update(agentDelegation)
      .set({ nextPollAt: new Date(now.getTime() + TRANSIENT_RETRY_MS) })
      .where(and(eq(agentDelegation.id, row.id), isNull(agentDelegation.resultAcknowledgedAt)));
    return false;
  }
}
