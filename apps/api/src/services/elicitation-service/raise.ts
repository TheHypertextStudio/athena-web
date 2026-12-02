/**
 * `@docket/api` — raise typed questions directly or materialize them from session transcript rows.
 *
 * @remarks
 * Pairs every `elicitation` transcript row with its persisted `agent_elicitation` record inside a
 * single database transaction, then emits the realtime event and dispatches actionable push
 * notifications.
 */
import {
  ELICITATION_DEFAULT_TTL_MS,
  ELICITATION_MAX_TTL_MS,
  ELICITATION_MIN_TTL_MS,
  parseElicitationAnswer,
  type ElicitationRequest,
} from '@docket/athena/elicitation';
import {
  agentElicitation,
  agentSession,
  db,
  sessionActivity,
  task,
  type Database,
} from '@docket/db';
import { and, asc, eq, sql } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../error';
import { emitElicitationEvent } from '../../routes/event-emit';
import {
  notifyElicitation,
  type ElicitationNotifyResult,
  type NotifyElicitationDeps,
} from '../elicitation-notify';
import { readAthenaPresence } from './presence';
import { ensureElicitationTask } from './task-home';
import { elicitationRequestFromToolInput } from './tool-input';
import {
  elicitationPermalink,
  type ElicitationRow,
  type RaiseElicitationInput,
  type RaiseElicitationResult,
  type SessionRow,
} from './types';

/** Everything {@link insertElicitationRow} needs; assembled by both entry points. */
interface InsertElicitationInput {
  readonly session: SessionRow;
  readonly activityId: string;
  readonly askedUserId: string;
  readonly organizationId: string;
  readonly taskId: string;
  readonly request: ElicitationRequest;
  readonly timeoutPolicy: ElicitationRequest['timeoutPolicy'];
  readonly derivable: boolean;
  readonly live: boolean;
  readonly expiresAt: Date;
  readonly toolUseId: string | null;
}

/** Normalized timeout policy paired with whether the declared default satisfied its spec. */
interface ResolvedTimeoutPolicy {
  readonly derivable: boolean;
  readonly timeoutPolicy: ElicitationRequest['timeoutPolicy'];
}

/** Inputs needed to broadcast and push-notify a newly persisted elicitation. */
interface BroadcastElicitationInput {
  readonly row: ElicitationRow;
  readonly organizationId: string;
  readonly sessionId: string;
  readonly askedUserId: string;
  readonly taskId: string;
  readonly request: ElicitationRequest;
  readonly now: Date;
  readonly notify: NotifyElicitationDeps;
}

/** One unmaterialized transcript activity row returned by the pending query. */
interface PendingElicitationActivity {
  readonly id: string;
  readonly body: Record<string, unknown>;
}

/** Clamp a requested wait into the range a question is allowed to hold work for. */
function clampTtl(ttlMs: number | undefined): number {
  if (ttlMs === undefined) return ELICITATION_DEFAULT_TTL_MS;
  return Math.min(Math.max(ttlMs, ELICITATION_MIN_TTL_MS), ELICITATION_MAX_TTL_MS);
}

/**
 * Downgrade a `derivable` policy to `ambiguous` when its declared default fails spec validation.
 *
 * @remarks
 * A promised default that does not satisfy its own spec is no default; downgrading at raise time
 * prevents the sweep from later recording an answer the agent could not have used.
 */
function resolveTimeoutPolicy(request: ElicitationRequest): ResolvedTimeoutPolicy {
  const derivable =
    request.timeoutPolicy === 'derivable' &&
    parseElicitationAnswer(request.spec, request.autoResolveValue).ok;
  if (derivable) return { derivable: true, timeoutPolicy: 'derivable' };
  const timeoutPolicy = request.timeoutPolicy === 'derivable' ? 'ambiguous' : request.timeoutPolicy;
  return { derivable: false, timeoutPolicy };
}

/**
 * Write the elicitation row and stamp its id back onto the transcript entry.
 *
 * @remarks
 * Shared by both entry points so the transcript row can never end up without the typed request
 * behind it — that pairing is the only way a reader gets from a line of text to a form.
 */
async function insertElicitationRow(
  tx: Database,
  input: InsertElicitationInput,
): Promise<ElicitationRow> {
  const [row] = await tx
    .insert(agentElicitation)
    .values({
      sessionId: input.session.id,
      activityId: input.activityId,
      organizationId: input.organizationId,
      askedUserId: input.askedUserId,
      taskId: input.taskId,
      toolUseId: input.toolUseId,
      question: input.request.question,
      actionSummary: input.request.actionSummary,
      spec: input.request.spec,
      timeoutPolicy: input.timeoutPolicy,
      timeSensitive: input.request.timeSensitive,
      live: input.live,
      autoResolveValue: input.derivable ? (input.request.autoResolveValue as never) : null,
      autoResolveReason: input.request.autoResolveReason,
      expiresAt: input.expiresAt,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('elicitation insert returned no row');

  await tx
    .update(sessionActivity)
    .set({
      body: {
        text: input.request.question,
        actionSummary: input.request.actionSummary,
        elicitationId: row.id,
        ...(input.toolUseId ? { toolUseId: input.toolUseId } : {}),
      },
    })
    .where(eq(sessionActivity.id, input.activityId));
  return row;
}

/** Emit the `elicitation_requested` event and deliver actionable web-push notifications. */
async function broadcastAndNotify(
  input: BroadcastElicitationInput,
): Promise<ElicitationNotifyResult> {
  await emitElicitationEvent({
    organizationId: input.organizationId,
    kind: 'elicitation_requested',
    sessionId: input.sessionId,
    elicitationId: input.row.id,
    askedUserId: input.askedUserId,
    occurredAt: input.now,
    question: input.request.question,
    expiresAt: input.row.expiresAt.toISOString(),
    permalink: elicitationPermalink(input.row.id),
  });

  const taskTitles = await db
    .select({ title: task.title })
    .from(task)
    .where(eq(task.id, input.taskId))
    .limit(1);
  // `taskId` was just proven to exist by `ensureElicitationTask`, a moment ago in this same
  // call — the `?? actionSummary` fallback only fires if the task was deleted in the instant
  // between that check and this read, a real but not fault-injectably-testable race.
  return notifyElicitation(
    input.row,
    /* v8 ignore next -- @preserve defensive: see remark above */
    taskTitles[0]?.title ?? input.request.actionSummary,
    input.notify,
  );
}

/** Materialize one unlinked `elicitation` transcript activity into an elicitation row. */
async function materializeOneActivity(
  session: SessionRow,
  askedUserId: string,
  activity: PendingElicitationActivity,
  now: Date,
  notify: NotifyElicitationDeps,
): Promise<RaiseElicitationResult> {
  const request = elicitationRequestFromToolInput({
    ...activity.body,
    question: activity.body['text'],
  });
  const { taskId, organizationId } = await ensureElicitationTask(
    session,
    request.actionSummary,
    request.question,
  );
  const { live } = await readAthenaPresence(askedUserId, now);
  const { derivable, timeoutPolicy } = resolveTimeoutPolicy(request);
  const toolUseId =
    typeof activity.body['toolUseId'] === 'string' ? activity.body['toolUseId'] : null;

  const row = await db.transaction((tx) =>
    insertElicitationRow(tx, {
      session,
      activityId: activity.id,
      askedUserId,
      organizationId,
      taskId,
      request,
      timeoutPolicy,
      derivable,
      live,
      expiresAt: new Date(now.getTime() + ELICITATION_DEFAULT_TTL_MS),
      toolUseId,
    }),
  );

  const notified = await broadcastAndNotify({
    row,
    organizationId,
    sessionId: session.id,
    askedUserId,
    taskId,
    request,
    now,
    notify,
  });

  return { elicitation: row, activityId: activity.id, taskId, live, notified };
}

/**
 * Raise one typed question against a session and block it on the answer.
 *
 * @remarks
 * The transcript row and the elicitation row are written in one transaction, so a crash between
 * "the person can see the question" and "the question has a deadline" is not representable. The
 * activity's body carries the elicitation id, which is how a transcript reader finds the typed
 * request behind a line of text.
 *
 * @param input - See {@link RaiseElicitationInput}.
 * @returns The persisted question and what it was attached to.
 * @throws {NotFoundError} When the session does not exist.
 * @throws {ConflictError} When the session cannot be given a task to hang the question on.
 */
export async function raiseElicitation(
  input: RaiseElicitationInput,
): Promise<RaiseElicitationResult> {
  const now = input.now ?? new Date();
  const sessions = await db
    .select()
    .from(agentSession)
    .where(eq(agentSession.id, input.sessionId))
    .limit(1);
  const session = sessions[0];
  if (!session) throw new NotFoundError('Session not found');
  const askedUserId = session.ownerUserId;
  if (!askedUserId) throw new ConflictError('Only owner-attributed work can ask its owner.');

  // The workspace on the row is the one its task lives in, not whatever focus the conversation
  // happened to carry: the task is the durable thing, and the card's link, the file-upload target
  // and the emitted event all have to agree with it.
  const { taskId, organizationId } = await ensureElicitationTask(
    session,
    input.request.actionSummary,
    input.request.question,
  );
  const { live } = await readAthenaPresence(askedUserId, now);
  const expiresAt = new Date(now.getTime() + clampTtl(input.ttlMs));
  const { derivable, timeoutPolicy } = resolveTimeoutPolicy(input.request);

  const created = await db.transaction(async (tx) => {
    const [activity] = await tx
      .insert(sessionActivity)
      .values({
        sessionId: session.id,
        // `session.executorKind` is always `'athena'` here: the check constraint on
        // `agent_session` pairs `executorKind = 'registered_agent'` with `owner_user_id IS
        // NULL`, and the guard a few lines up already refused any session without an owner.
        /* v8 ignore next -- @preserve defensive: see remark above */
        organizationId: session.executorKind === 'athena' ? null : organizationId,
        type: 'elicitation',
        body: {
          text: input.request.question,
          actionSummary: input.request.actionSummary,
          ...(input.toolUseId ? { toolUseId: input.toolUseId } : {}),
        },
      })
      .returning({ id: sessionActivity.id });
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!activity) throw new Error('elicitation activity insert returned no row');

    return insertElicitationRow(tx, {
      session,
      activityId: activity.id,
      askedUserId,
      organizationId,
      taskId,
      request: input.request,
      timeoutPolicy,
      derivable,
      live,
      expiresAt,
      toolUseId: input.toolUseId ?? null,
    });
  });

  const notified = await broadcastAndNotify({
    row: created,
    organizationId,
    sessionId: session.id,
    askedUserId,
    taskId,
    request: input.request,
    now,
    notify: input.notify ?? {},
  });

  return { elicitation: created, activityId: created.activityId, taskId, live, notified };
}

/**
 * Give every transcript question that has no typed request behind it one.
 *
 * @remarks
 * The agent loop writes its `elicitation` transcript rows inside the same transaction as the rest
 * of an assistant turn, behind a run-generation fence that this service must not reach into. So the
 * loop writes the row and calls this immediately afterwards; the pairing is idempotent (the unique
 * index on `activity_id` is the backstop) and recovers on the next turn if the process dies in
 * between, which is why the loop can stay ignorant of tasks, deadlines and notifications.
 *
 * @param sessionId - The session whose transcript to reconcile.
 * @param now - The clock; injected so tests can fast-forward.
 * @param notify - Push-sender injection for tests.
 * @returns The questions that were materialized by this call.
 */
export async function materializeElicitations(
  sessionId: string,
  now: Date = new Date(),
  notify: NotifyElicitationDeps = {},
): Promise<readonly RaiseElicitationResult[]> {
  const sessions = await db
    .select()
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  const session = sessions[0];
  if (!session?.ownerUserId) return [];
  const askedUserId = session.ownerUserId;

  const pending = await db
    .select({ id: sessionActivity.id, body: sessionActivity.body })
    .from(sessionActivity)
    .leftJoin(agentElicitation, eq(agentElicitation.activityId, sessionActivity.id))
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'elicitation'),
        sql`${agentElicitation.id} is null`,
      ),
    )
    .orderBy(asc(sessionActivity.createdAt));
  if (pending.length === 0) return [];

  const results: RaiseElicitationResult[] = [];
  for (const activity of pending) {
    results.push(await materializeOneActivity(session, askedUserId, activity, now, notify));
  }
  return results;
}
