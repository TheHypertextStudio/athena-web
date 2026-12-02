/**
 * Relay dispatch orchestration for prepared Lattice delegations.
 *
 * @module
 */
import { agentDelegation, db } from '@docket/db';
import type { RelayRuntimeRegistrationView } from '@lovelace-ai/compute';
import { and, eq, isNull, lte, or } from 'drizzle-orm';

import { promptForSession } from '../lattice-delegation-prompt';
import {
  authorizationFailureCode,
  authorizeDelegation,
  relayTerminalFailureCode,
} from './authorization';
import { cancelRemoteWork, settleCancellationIntent } from './cancellation';
import { loadReplyKey, usableWorkKey } from './keys';
import {
  recordTransientRelayFailure,
  settleCanceled,
  settledAs,
  settleFailure,
} from './settlement';
import {
  abandonAcceptedWork,
  buildRuntimeMetadata,
  claimPreparedSubmission,
  completeSubmittedDelegation,
  deferRateLimitedSubmission,
  recordAcceptedSubmission,
  submissionClaim,
  type SubmitOutcome,
} from './submit-tx';
import type {
  ConnectionRow,
  DelegationRow,
  LatticeDelegationDependencies,
  StoredReplyKey,
} from './types';

interface ValidatedPreparedRow {
  readonly connection: ConnectionRow;
  readonly replyKey: StoredReplyKey;
  readonly deadlineAt: Date;
}

interface PreparedSubmissionContext {
  readonly connection: ConnectionRow;
  readonly runtime: RelayRuntimeRegistrationView;
  readonly workKey: RelayRuntimeRegistrationView['workKeys'][number];
  readonly command: unknown;
  readonly deadlineAt: Date;
}

interface BuildSubmissionContextInput {
  readonly row: DelegationRow;
  readonly validated: ValidatedPreparedRow;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

interface DispatchPreparedInput {
  readonly row: DelegationRow;
  readonly context: PreparedSubmissionContext;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

type ValidationResult =
  | { readonly ok: true; readonly validated: ValidatedPreparedRow }
  | { readonly ok: false; readonly outcome: SubmitOutcome };

type ContextBuildResult =
  | { readonly ok: true; readonly context: PreparedSubmissionContext }
  | { readonly ok: false; readonly outcome: SubmitOutcome };

async function validatePreparedRow(row: DelegationRow, now: Date): Promise<ValidationResult> {
  const initialAuthorization = await authorizeDelegation(row);
  if (!initialAuthorization.authorized) {
    await settleFailure({
      delegationId: row.id,
      sessionId: row.sessionId,
      code: initialAuthorization.failureCode,
      workState: null,
      now,
    });
    return { ok: false, outcome: 'failed' };
  }
  if (!row.replyKeyCiphertext || !row.deadlineAt) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'result_key_invalid',
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  if (now >= row.deadlineAt) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'work_expired',
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  try {
    return {
      ok: true,
      validated: {
        connection: initialAuthorization.context.connection,
        replyKey: loadReplyKey(row.replyKeyCiphertext),
        deadlineAt: row.deadlineAt,
      },
    };
  } catch {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'result_key_invalid',
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
}

async function buildSubmissionContext(
  input: BuildSubmissionContextInput,
): Promise<ContextBuildResult> {
  const { row, validated, now, deps } = input;
  const { connection, replyKey, deadlineAt } = validated;
  const runtimes = await deps.listRuntimes(connection);
  const runtime = runtimes.find((candidate) => candidate.latticeId === row.runtimeId);
  if (runtime?.accountId !== connection.accountId) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'runtime_not_found',
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  const workKey = usableWorkKey(runtime, now);
  if (!workKey) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'runtime_key_expired',
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  const instruction = await promptForSession(row);
  const command = deps.buildAgentTaskCommand({
    instruction,
    logicalSubmissionId: row.logicalSubmissionId,
    replyPublicKey: replyKey.publicKey,
    deadlineAt,
    toolPolicy: [],
    executionMode: 'long_running',
    model: 'poolside/laguna-s-2.1',
    input: {
      organizationId: row.organizationId,
      taskId: row.taskId,
      assignmentId: row.assignmentId,
    },
    metadata: {
      docketDelegationId: row.id,
      docketSessionId: row.sessionId,
      docketTaskId: row.taskId,
      docketAssignmentId: row.assignmentId,
    },
  });
  return { ok: true, context: { connection, runtime, workKey, command, deadlineAt } };
}

async function checkPreSubmitAuthorization(
  row: DelegationRow,
  runtimeAccountId: string,
  now: Date,
): Promise<
  | { readonly ok: true; readonly connection: ConnectionRow }
  | { readonly ok: false; readonly outcome: SubmitOutcome }
> {
  const finalAuthorization = await authorizeDelegation(row);
  if (!finalAuthorization.authorized) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: finalAuthorization.failureCode,
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  /* v8 ignore next -- @preserve defensive: the connection account cannot change between two reads in one pass */
  if (runtimeAccountId !== finalAuthorization.context.connection.accountId) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'oauth_invalid',
        workState: null,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  const beforeSubmit = await submissionClaim(row);
  if (beforeSubmit === 'cancel') {
    const outcome = settledAs(
      await settleCanceled({
        delegationId: row.id,
        sessionId: row.sessionId,
        workState: null,
        now,
      }),
      'canceled',
    );
    return { ok: false, outcome };
  }
  if (beforeSubmit !== 'continue') return { ok: false, outcome: 'skipped' };
  return { ok: true, connection: finalAuthorization.context.connection };
}

interface PostSubmitOwnershipInput {
  readonly row: DelegationRow;
  readonly acceptedState: string;
  readonly expectedAccountId: string;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

async function verifyPostSubmitOwnership(
  input: PostSubmitOwnershipInput,
): Promise<SubmitOutcome | null> {
  const { row, acceptedState, expectedAccountId, now, deps } = input;
  const postSubmitAuthorization = await authorizeDelegation(row);
  if (!postSubmitAuthorization.authorized) {
    return await abandonAcceptedWork({
      row,
      acceptedState,
      settlementCode: postSubmitAuthorization.failureCode,
      now,
      deps,
    });
  }
  /* v8 ignore next -- @preserve defensive: the account cannot change inside the transaction that just read it */
  if (postSubmitAuthorization.context.connection.accountId !== expectedAccountId) {
    return await abandonAcceptedWork({
      row,
      acceptedState,
      settlementCode: 'oauth_invalid',
      now,
      deps,
    });
  }
  const afterSubmit = await submissionClaim(row);
  if (afterSubmit === 'cancel') {
    return await abandonAcceptedWork({
      row,
      acceptedState,
      settlementCode: null,
      now,
      deps,
    });
  }
  if (afterSubmit === 'settled') {
    // Nothing owns this accepted work any more, so Lattice must be told to drop it.
    await cancelRemoteWork(row, deps);
    return 'skipped';
  }
  if (afterSubmit === 'reassigned') return 'skipped';
  return null;
}

async function dispatchPreparedToRelay(input: DispatchPreparedInput): Promise<SubmitOutcome> {
  const { row, context, now, deps } = input;
  const preSubmit = await checkPreSubmitAuthorization(row, context.runtime.accountId, now);
  if (!preSubmit.ok) return preSubmit.outcome;
  const finalAccountId = preSubmit.connection.accountId;
  /* v8 ignore next -- @preserve defensive: authorizeDelegation guarantees accountId is non-null */
  if (!finalAccountId) return 'skipped';

  const accepted = await deps.submitWork(preSubmit.connection, {
    latticeId: row.runtimeId,
    accountId: finalAccountId,
    controllerId: `docket:${row.ownerUserId}`,
    logicalSubmissionId: row.logicalSubmissionId,
    workId: row.workId,
    plaintext: new TextEncoder().encode(JSON.stringify(context.command)),
    deadlineAt: context.deadlineAt.toISOString(),
    keyId: context.workKey.keyId,
    recipientPublicKey: context.workKey.publicKey,
  });

  const ownershipOutcome = await verifyPostSubmitOwnership({
    row,
    acceptedState: accepted.state,
    expectedAccountId: finalAccountId,
    now,
    deps,
  });
  if (ownershipOutcome) return ownershipOutcome;

  const runtimeMetadata = buildRuntimeMetadata(context.runtime, accepted);
  if (accepted.state === 'rate_limited' || accepted.state === 'queue_full') {
    return await deferRateLimitedSubmission({
      row,
      accepted,
      runtimeMetadata,
      expectedAccountId: finalAccountId,
      now,
    });
  }
  if (accepted.workId !== row.workId) {
    throw new Error('relay changed the caller-minted work id');
  }
  const acceptedOutcome = await recordAcceptedSubmission({
    row,
    accepted,
    runtimeMetadata,
    expectedAccountId: finalAccountId,
    now,
  });
  return await completeSubmittedDelegation({
    row,
    acceptedState: accepted.state,
    acceptedOutcome,
    now,
    deps,
  });
}

/** Execute one claimed submission against Lovelace Lattice, settling or compensating failures. */
export async function submitPrepared(
  row: DelegationRow,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<SubmitOutcome> {
  const validation = await validatePreparedRow(row, now);
  if (!validation.ok) return validation.outcome;

  try {
    const built = await buildSubmissionContext({
      row,
      validated: validation.validated,
      now,
      deps,
    });
    if (!built.ok) return built.outcome;
    return await dispatchPreparedToRelay({ row, context: built.context, now, deps });
  } catch (cause) {
    const failureCode =
      authorizationFailureCode(cause) ?? relayTerminalFailureCode(cause, 'submit');
    if (failureCode) {
      return settledAs(
        await settleFailure({
          delegationId: row.id,
          sessionId: row.sessionId,
          code: failureCode,
          workState: null,
          now,
        }),
        'failed',
      );
    }
    const abandoned = await recordTransientRelayFailure(row, now);
    if (!abandoned) return 'skipped';
    const outcome = await settleCancellationIntent(abandoned, now, deps);
    /* v8 ignore next -- @preserve defensive: a compensation that stays pending is retried by the scheduler */
    return outcome === 'pending' ? 'skipped' : outcome;
  }
}

/** Submit one newly prepared session immediately, using the scheduler's durable claim path. */
export async function submitPreparedLatticeDelegation(
  sessionId: string,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<SubmitOutcome> {
  const [row] = await db
    .select()
    .from(agentDelegation)
    .where(
      and(
        eq(agentDelegation.sessionId, sessionId),
        eq(agentDelegation.status, 'prepared'),
        or(isNull(agentDelegation.nextPollAt), lte(agentDelegation.nextPollAt, now)),
      ),
    )
    .limit(1);
  if (!row) return 'skipped';
  const claimed = await claimPreparedSubmission(row, now);
  if (!claimed) return 'skipped';
  return await submitPrepared(claimed, now, deps);
}
