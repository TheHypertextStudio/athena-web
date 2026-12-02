/**
 * Polling submitted Lattice work, persisting progress thoughts, and settling terminal events.
 *
 * @module
 */
import { agentDelegation, agentSession, db, sessionActivity } from '@docket/db';
import type {
  RelayWorkExpiryEvent,
  RelayWorkProgressEvent,
  RelayWorkResultEvent,
} from '@lovelace-ai/compute';
import type { RelayWorkState } from '@lovelace-ai/lattice-relay-client';
import { and, eq } from 'drizzle-orm';

import {
  authorizationFailureCode,
  authorizeDelegation,
  relayTerminalFailureCode,
} from './authorization';
import { abandonSubmittedWork, settleCancellationIntent } from './cancellation';
import { loadReplyKey } from './keys';
import { proposeResult } from './proposals';
import {
  recordTransientRelayFailure,
  settleCanceled,
  settledAs,
  settleFailure,
} from './settlement';
import type {
  ConnectionRow,
  DelegationRow,
  LatticeDelegationDependencies,
  StoredReplyKey,
  SurfaceWorkEventsResponse,
} from './types';

/** Outcome from polling one submitted delegation. */
export type PollOutcome = 'polled' | 'proposed' | 'failed' | 'canceled' | 'skipped';

interface PersistProgressInput {
  readonly row: DelegationRow;
  readonly event: RelayWorkProgressEvent;
  readonly expectedCursor: string;
  readonly payload: unknown;
  readonly workState: RelayWorkState;
  readonly now: Date;
}

interface ApplyProgressInput {
  readonly row: DelegationRow;
  readonly response: SurfaceWorkEventsResponse;
  readonly replyKey: StoredReplyKey;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

interface RecordIdlePollInput {
  readonly row: DelegationRow;
  readonly response: SurfaceWorkEventsResponse;
  readonly expectedCursor: string;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

interface SettleTerminalInput {
  readonly row: DelegationRow;
  readonly terminal: RelayWorkResultEvent | RelayWorkExpiryEvent;
  readonly workState: RelayWorkState;
  readonly replyKey: StoredReplyKey;
  readonly now: Date;
  readonly deps: LatticeDelegationDependencies;
}

type PollPrecheck =
  | { readonly ok: true; readonly connection: ConnectionRow; readonly replyKey: StoredReplyKey }
  | { readonly ok: false; readonly outcome: PollOutcome };

type ProgressResult =
  | { readonly ok: true; readonly cursor: string }
  | { readonly ok: false; readonly outcome: PollOutcome };

function progressText(payload: unknown): string | null {
  if (!payload || typeof payload !== 'object') return null;
  const record = payload as Record<string, unknown>;
  for (const field of ['text', 'message', 'step'] as const) {
    const value = record[field];
    if (typeof value === 'string' && value.trim().length > 0) return value.trim();
  }
  return null;
}

async function persistProgress(
  input: PersistProgressInput,
): Promise<'persisted' | 'stale' | 'access_lost' | 'oauth_invalid'> {
  const { row, event, expectedCursor, payload, workState, now } = input;
  return await db.transaction(async (tx) => {
    const authorization = await authorizeDelegation(row, tx);
    /* v8 ignore next -- @preserve defensive: the account cannot change inside the transaction that just read it */
    if (!authorization.authorized) return authorization.failureCode;
    const [claimed] = await tx
      .update(agentDelegation)
      .set({ relayCursor: event.cursor, workState, failureCode: null })
      .where(
        and(
          eq(agentDelegation.id, row.id),
          eq(agentDelegation.status, 'submitted'),
          eq(agentDelegation.relayCursor, expectedCursor),
        ),
      )
      .returning({ id: agentDelegation.id });
    /* v8 ignore next -- @preserve defensive: a concurrent poll advanced the cursor first */
    if (!claimed) return 'stale';
    const text = progressText(payload);
    if (text) {
      await tx.insert(sessionActivity).values({
        sessionId: row.sessionId,
        organizationId: null,
        type: 'thought',
        body: { text, source: 'lattice', relayCursor: event.cursor },
      });
      await tx
        .update(agentSession)
        .set({ currentStep: text, currentStepAt: now })
        .where(eq(agentSession.id, row.sessionId));
    }
    return 'persisted';
  });
}

async function preparePollPrecheck(
  row: DelegationRow,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<PollPrecheck> {
  const initialAuthorization = await authorizeDelegation(row);
  if (!initialAuthorization.authorized) {
    return {
      ok: false,
      outcome: await abandonSubmittedWork(row, initialAuthorization.failureCode, now, deps),
    };
  }
  /* v8 ignore next -- @preserve defensive: the reply-key lifecycle constraint keeps a submitted row keyed */
  if (!row.replyKeyCiphertext) {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'result_key_invalid',
        workState: row.workState,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
  try {
    return {
      ok: true,
      connection: initialAuthorization.context.connection,
      replyKey: loadReplyKey(row.replyKeyCiphertext),
    };
  } catch {
    const outcome = settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'result_key_invalid',
        workState: row.workState,
        now,
      }),
      'failed',
    );
    return { ok: false, outcome };
  }
}

async function applyProgressEvents(input: ApplyProgressInput): Promise<ProgressResult> {
  const { row, response, replyKey, now, deps } = input;
  let expectedCursor = row.relayCursor;
  const progressEvents = response.events.filter(
    (event): event is RelayWorkProgressEvent => event.kind === 'progress',
  );
  for (const progress of progressEvents) {
    if (progress.cursor === expectedCursor) continue;
    let payload: unknown;
    try {
      payload = await deps.openWork(progress.sealed, replyKey.privateKey, {
        latticeId: row.runtimeId,
        workId: row.workId,
      });
    } catch {
      const outcome = settledAs(
        await settleFailure({
          delegationId: row.id,
          sessionId: row.sessionId,
          code: 'result_decryption_failed',
          workState: response.state,
          now,
          retainReplyKey: true,
        }),
        'failed',
      );
      return { ok: false, outcome };
    }
    const persistence = await persistProgress({
      row,
      event: progress,
      expectedCursor,
      payload,
      workState: response.state,
      now,
    });
    if (persistence === 'access_lost' || persistence === 'oauth_invalid') {
      return { ok: false, outcome: await abandonSubmittedWork(row, persistence, now, deps) };
    }
    /* v8 ignore next -- @preserve defensive: a concurrent poll advanced the cursor first */
    if (persistence === 'stale') {
      return { ok: false, outcome: 'skipped' };
    }
    expectedCursor = progress.cursor;
  }
  return { ok: true, cursor: expectedCursor };
}

async function recordIdlePoll(input: RecordIdlePollInput): Promise<PollOutcome> {
  const { row, response, expectedCursor, now, deps } = input;
  const postPollAuthorization = await authorizeDelegation(row);
  if (!postPollAuthorization.authorized) {
    return await abandonSubmittedWork(row, postPollAuthorization.failureCode, now, deps);
  }
  const unauthorized = await db.transaction(async (tx) => {
    const authorization = await authorizeDelegation(row, tx);
    if (!authorization.authorized) return authorization.failureCode;
    await tx
      .update(agentDelegation)
      .set({
        workState: response.state,
        relayCursor: expectedCursor,
        failureCode: null,
        nextPollAt: new Date(now.getTime() + response.nextPollAfterMs),
      })
      .where(
        and(
          eq(agentDelegation.id, row.id),
          eq(agentDelegation.status, 'submitted'),
          eq(agentDelegation.relayCursor, expectedCursor),
        ),
      );
    return null;
  });
  if (unauthorized) return await abandonSubmittedWork(row, unauthorized, now, deps);
  return 'polled';
}

async function settleTerminalEvent(input: SettleTerminalInput): Promise<PollOutcome> {
  const { row, terminal, workState, replyKey, now, deps } = input;
  if (terminal.kind === 'expiry') {
    return settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'work_expired',
        workState,
        now,
        terminalOutcome: { outcome: 'expired', payload: terminal },
        relayCursor: terminal.cursor,
      }),
      'failed',
    );
  }
  let payload: unknown;
  try {
    payload = await deps.openWork(terminal.sealed, replyKey.privateKey, {
      latticeId: row.runtimeId,
      workId: row.workId,
    });
  } catch {
    return settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: 'result_decryption_failed',
        workState,
        now,
        retainReplyKey: true,
        relayCursor: terminal.cursor,
      }),
      'failed',
    );
  }
  if (terminal.outcome === 'completed') {
    return await proposeResult({ row, payload, relayCursor: terminal.cursor, now });
  }
  if (terminal.outcome === 'cancelled') {
    return settledAs(
      await settleCanceled({
        delegationId: row.id,
        sessionId: row.sessionId,
        workState,
        now,
        terminalOutcome: { outcome: terminal.outcome, payload },
        relayCursor: terminal.cursor,
      }),
      'canceled',
    );
  }
  const code = terminal.outcome === 'work_key_expired' ? 'runtime_key_expired' : 'execution_failed';
  return settledAs(
    await settleFailure({
      delegationId: row.id,
      sessionId: row.sessionId,
      code,
      workState,
      now,
      terminalOutcome: { outcome: terminal.outcome, payload },
      relayCursor: terminal.cursor,
    }),
    'failed',
  );
}

async function handlePollException(
  row: DelegationRow,
  cause: unknown,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<PollOutcome> {
  const failureCode = authorizationFailureCode(cause) ?? relayTerminalFailureCode(cause, 'poll');
  if (failureCode === 'unknown_work') {
    return settledAs(
      await settleFailure({
        delegationId: row.id,
        sessionId: row.sessionId,
        code: failureCode,
        workState: row.workState,
        now,
      }),
      'failed',
    );
  }
  if (failureCode) {
    return await abandonSubmittedWork(row, failureCode, now, deps);
  }
  const abandoned = await recordTransientRelayFailure(row, now);
  if (!abandoned) return 'skipped';
  const outcome = await settleCancellationIntent(abandoned, now, deps);
  /* v8 ignore next -- @preserve defensive: a compensation that stays pending is retried by the scheduler */
  return outcome === 'pending' ? 'skipped' : outcome;
}

/** Poll one submitted delegation, apply encrypted progress thoughts, and settle terminal output. */
export async function pollSubmitted(
  row: DelegationRow,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<PollOutcome> {
  const precheck = await preparePollPrecheck(row, now, deps);
  if (!precheck.ok) return precheck.outcome;
  const { connection, replyKey } = precheck;

  try {
    const finalAuthorization = await authorizeDelegation(row);
    if (!finalAuthorization.authorized) {
      return await abandonSubmittedWork(row, finalAuthorization.failureCode, now, deps);
    }
    /* v8 ignore next -- @preserve defensive: the account cannot change between two reads in one pass */
    if (finalAuthorization.context.connection.accountId !== connection.accountId) {
      return await abandonSubmittedWork(row, 'oauth_invalid', now, deps);
    }
    const response = await deps.pollEvents(
      finalAuthorization.context.connection,
      row.workId,
      row.relayCursor,
    );
    if (response.workId !== row.workId) {
      return settledAs(
        await settleFailure({
          delegationId: row.id,
          sessionId: row.sessionId,
          code: 'unknown_work',
          workState: row.workState,
          now,
        }),
        'failed',
      );
    }
    const progress = await applyProgressEvents({ row, response, replyKey, now, deps });
    if (!progress.ok) return progress.outcome;

    const terminal = response.events.find(
      (event): event is RelayWorkResultEvent | RelayWorkExpiryEvent => event.kind !== 'progress',
    );
    if (!terminal) {
      return await recordIdlePoll({
        row,
        response,
        expectedCursor: progress.cursor,
        now,
        deps,
      });
    }
    return await settleTerminalEvent({
      row,
      terminal,
      workState: response.state,
      replyKey,
      now,
      deps,
    });
  } catch (cause) {
    return await handlePollException(row, cause, now, deps);
  }
}
