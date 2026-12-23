/**
 * Read queries and summary/detail projections for personal Athena sessions and activity.
 */
import { agentSession, athenaAssignment, db, sessionActivity } from '@docket/db';
import type {
  AthenaInvocationContext,
  AthenaOverviewOut,
  AthenaPulseOut,
  AthenaSessionDetailOut,
  AthenaSessionSummaryOut,
} from '@docket/athena/agent-contract';
import { and, asc, count, desc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';
import type { z } from 'zod';

import type { SessionRow } from '../agent-session-helpers';
import { resolveAthenaDisplay, resolveAthenaDisplays } from '../me-athena-context';
import { toPersonalActivityOut } from '../me-athena-activity';
import { athenaWorkConditions, type AthenaWorkScope } from '../me-athena-scope';

import { deviceFailureFor } from './device-recovery';
import {
  DEFAULT_ACTIVITY_QUERY,
  DEFAULT_OVERVIEW_QUERY,
  FINISHED_STATUSES,
  NEEDS_YOU_STATUSES,
  WORKING_STATUSES,
  decodeHistoryCursor,
  encodeHistoryCursor,
  loadOwnedSession,
  queueState,
  type ActivityCursor,
  type ActivityHistoryPage,
  type ActivityHistoryQuery,
  type ActivityMetadata,
  type HistoryCursorScope,
  type OverviewQuery,
  type SessionLanePage,
} from './shared';

/** Counts across the three overview lifecycle lanes. */
export type PulseCounts = z.input<typeof AthenaPulseOut> & {
  readonly finished: number;
};

type SessionSummary = z.input<typeof AthenaSessionSummaryOut>;
type DisplayInfo = Awaited<ReturnType<typeof resolveAthenaDisplay>>;

/** Resolve the effective invocation context for a session from metadata or persisted workspace. */
function resolveSessionContext(
  session: SessionRow,
  metadata: ActivityMetadata | undefined,
): z.input<typeof AthenaInvocationContext> | null {
  return (
    metadata?.context ??
    (session.contextOrganizationId ? { workspaceId: session.contextOrganizationId } : null)
  );
}

/** Convert bounded overview metadata to a display-safe summary. */
export async function personalSummaryFromMetadata(
  ownerUserId: string,
  session: SessionRow,
  metadata: ActivityMetadata,
  resolvedDisplay?: DisplayInfo,
): Promise<SessionSummary> {
  const persistedContext = resolveSessionContext(session, metadata);
  const display = resolvedDisplay ?? (await resolveAthenaDisplay(ownerUserId, persistedContext));
  return {
    id: session.id,
    kind: session.kind,
    status: session.status,
    queueState: queueState(session.status),
    objective: metadata.objective,
    context: display.context,
    workspace: display.workspace,
    ...(metadata.assignmentId ? { assignmentId: metadata.assignmentId } : {}),
    startedAt: session.startedAt?.toISOString() ?? null,
    endedAt: session.endedAt?.toISOString() ?? null,
    createdAt: session.createdAt.toISOString(),
  };
}

/** The work an assignment's runs are about, and which run is its latest. */
type AssignmentTarget = Pick<
  typeof athenaAssignment.$inferSelect,
  'id' | 'organizationId' | 'entityType' | 'entityId' | 'activeSessionId'
>;

/** The assignment a session's brief says it is a run of. */
function briefAssignmentId(body: (typeof sessionActivity.$inferSelect)['body']): string | null {
  const id = body['assignmentId'];
  return typeof id === 'string' ? id : null;
}

/** Load the assignments named by a set of session briefs. */
async function assignmentTargets(
  ids: readonly string[],
): Promise<ReadonlyMap<string, AssignmentTarget>> {
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({
      id: athenaAssignment.id,
      organizationId: athenaAssignment.organizationId,
      entityType: athenaAssignment.entityType,
      entityId: athenaAssignment.entityId,
      activeSessionId: athenaAssignment.activeSessionId,
    })
    .from(athenaAssignment)
    .where(inArray(athenaAssignment.id, [...ids]));
  return new Map(rows.map((row) => [row.id, row]));
}

/**
 * An assignment run's focus is the work it was assigned to.
 *
 * @remarks
 * A run's brief records its `assignmentId` and no `context`, so without this the run would appear
 * nowhere on the task it is about.
 */
function assignmentMetadata(
  sessionId: string,
  assignment: AssignmentTarget | undefined,
): Partial<ActivityMetadata> {
  if (!assignment) return {};
  return {
    context: {
      workspaceId: assignment.organizationId,
      source: { type: assignment.entityType, id: assignment.entityId },
    },
    ...(assignment.activeSessionId === sessionId ? { assignmentId: assignment.id } : {}),
  };
}

/** Load only the first response and latest contextual row for every overview session. */
export async function metadataBySession(
  sessionIds: readonly string[],
): Promise<ReadonlyMap<string, ActivityMetadata>> {
  if (sessionIds.length === 0) return new Map();
  const [briefs, contexts] = await Promise.all([
    db
      .selectDistinctOn([sessionActivity.sessionId], {
        sessionId: sessionActivity.sessionId,
        body: sessionActivity.body,
      })
      .from(sessionActivity)
      .where(
        and(
          inArray(sessionActivity.sessionId, [...sessionIds]),
          eq(sessionActivity.type, 'response'),
        ),
      )
      .orderBy(sessionActivity.sessionId, asc(sessionActivity.createdAt), asc(sessionActivity.id)),
    db
      .selectDistinctOn([sessionActivity.sessionId], {
        sessionId: sessionActivity.sessionId,
        body: sessionActivity.body,
      })
      .from(sessionActivity)
      .where(
        and(
          inArray(sessionActivity.sessionId, [...sessionIds]),
          sql`${sessionActivity.body} ? 'context'`,
        ),
      )
      .orderBy(
        sessionActivity.sessionId,
        desc(sessionActivity.createdAt),
        desc(sessionActivity.id),
      ),
  ]);
  const assignments = await assignmentTargets([
    ...new Set(briefs.flatMap(({ body }) => briefAssignmentId(body) ?? [])),
  ]);
  const grouped = new Map<string, ActivityMetadata>();
  for (const row of briefs) {
    grouped.set(row.sessionId, {
      objective:
        typeof row.body.text === 'string' && row.body.text.length > 0 ? row.body.text : null,
      context: null,
      ...assignmentMetadata(row.sessionId, assignments.get(briefAssignmentId(row.body) ?? '')),
    });
  }
  for (const row of contexts) {
    const current = grouped.get(row.sessionId) ?? { objective: null, context: null };
    // Every writer of a `context` key follows the same `...(context ? { context } : {})`
    // pattern (see `appendMessage` and `raiseElicitation`): the key is included only with a
    // real object, never set to an explicit `null`. The SQL filter above only proves the key
    // exists, not its value, so the fallback stays as the honest defensive read of that.
    /* v8 ignore next -- @preserve defensive: see remark above */
    grouped.set(row.sessionId, { ...current, context: row.body.context ?? null });
  }
  return grouped;
}

/** Build one display-safe summary without loading the session's unbounded activity history. */
export async function personalSummaryForSession(
  ownerUserId: string,
  session: SessionRow,
): Promise<SessionSummary> {
  const metadata = (await metadataBySession([session.id])).get(session.id) ?? {
    objective: null,
    context: null,
  };
  return personalSummaryFromMetadata(ownerUserId, session, metadata);
}

/** Count durable queue states without loading any session or activity body. */
export async function pulseCounts(scope: AthenaWorkScope): Promise<PulseCounts> {
  const rows = await db
    .select({ status: agentSession.status, total: count() })
    .from(agentSession)
    .where(and(...athenaWorkConditions(scope)))
    .groupBy(agentSession.status);
  const total = (statuses: readonly SessionRow['status'][]): number =>
    rows.filter((row) => statuses.includes(row.status)).reduce((sum, row) => sum + row.total, 0);
  return {
    needsYou: total(NEEDS_YOU_STATUSES),
    working: total(WORKING_STATUSES),
    finished: total(FINISHED_STATUSES),
  };
}

/** Load one newest-first keyset page, returned oldest-first for direct timeline rendering. */
export async function sessionActivityHistoryPage(
  sessionId: string,
  query: ActivityHistoryQuery,
): Promise<ActivityHistoryPage> {
  const cursor = decodeHistoryCursor(query.cursor, 'activity');
  const rows = await db
    .select()
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        ne(sessionActivity.type, 'thought'),
        cursor
          ? or(
              lt(sessionActivity.createdAt, cursor.createdAt),
              and(
                eq(sessionActivity.createdAt, cursor.createdAt),
                lt(sessionActivity.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(desc(sessionActivity.createdAt), desc(sessionActivity.id))
    .limit(query.limit + 1);
  const hasMore = rows.length > query.limit;
  const newestFirst = hasMore ? rows.slice(0, query.limit) : rows;
  const oldest = newestFirst.at(-1);
  return {
    activities: [...newestFirst].reverse(),
    ...(hasMore && oldest
      ? { nextCursor: encodeHistoryCursor('activity', oldest.createdAt, oldest.id) }
      : {}),
  };
}

/**
 * Resolve a persisted SSE event id into its deterministic timestamp/id cursor.
 *
 * @remarks
 * `id` is never falsy in practice — the one call site already guards with
 * `lastEventId ? await activityCursor(...) : null`, so an empty id never reaches here. No
 * defensive re-check: a second guard for a condition the caller already excludes is dead code,
 * not safety.
 */
export async function activityCursor(
  sessionId: string,
  id: string,
): Promise<ActivityCursor | null> {
  const rows = await db
    .select({ createdAt: sessionActivity.createdAt, id: sessionActivity.id })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.id, id),
        ne(sessionActivity.type, 'thought'),
      ),
    )
    .limit(1);
  return rows[0] ?? null;
}

/** Read only visible activity strictly after a deterministic timestamp/id cursor. */
export async function sessionActivitiesAfter(
  sessionId: string,
  cursor: ActivityCursor | null,
): Promise<(typeof sessionActivity.$inferSelect)[]> {
  return db
    .select()
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        ne(sessionActivity.type, 'thought'),
        cursor
          ? or(
              gt(sessionActivity.createdAt, cursor.createdAt),
              and(
                eq(sessionActivity.createdAt, cursor.createdAt),
                gt(sessionActivity.id, cursor.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(asc(sessionActivity.createdAt), asc(sessionActivity.id));
}

/** Build one detail response after a mutation may have settled execution. */
export async function personalDetail(
  ownerUserId: string,
  id: string,
  query: ActivityHistoryQuery = DEFAULT_ACTIVITY_QUERY,
): Promise<z.input<typeof AthenaSessionDetailOut>> {
  const session = await loadOwnedSession(ownerUserId, id);
  const [summary, page, deviceFailure] = await Promise.all([
    personalSummaryForSession(ownerUserId, session),
    sessionActivityHistoryPage(id, query),
    deviceFailureFor(session),
  ]);
  return {
    ...summary,
    activities: page.activities.map(toPersonalActivityOut),
    ...(page.nextCursor ? { activityNextCursor: page.nextCursor } : {}),
    ...(deviceFailure ? { deviceFailure } : {}),
  };
}

/** Parameters for loading one paginated overview session lane. */
interface SessionLanePageInput {
  readonly owner: AthenaWorkScope;
  readonly statuses: readonly SessionRow['status'][];
  readonly scope: Exclude<HistoryCursorScope, 'activity'>;
  readonly token: string | undefined;
  readonly limit: number;
}

/** Load one independently bounded queue lane in stable newest-first order. */
async function sessionLanePage(input: SessionLanePageInput): Promise<SessionLanePage> {
  const cursor = decodeHistoryCursor(input.token, input.scope);
  const rows = await db
    .select()
    .from(agentSession)
    .where(
      and(
        ...athenaWorkConditions(input.owner),
        inArray(agentSession.status, [...input.statuses]),
        cursor
          ? or(
              lt(agentSession.createdAt, cursor.createdAt),
              and(eq(agentSession.createdAt, cursor.createdAt), lt(agentSession.id, cursor.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(agentSession.createdAt), desc(agentSession.id))
    .limit(input.limit + 1);
  const hasMore = rows.length > input.limit;
  const sessions = hasMore ? rows.slice(0, input.limit) : rows;
  const last = sessions.at(-1);
  return {
    sessions,
    ...(hasMore && last
      ? { nextCursor: encodeHistoryCursor(input.scope, last.createdAt, last.id) }
      : {}),
  };
}

/** Batch-resolve distinct display contexts for overview rows in a single pass. */
async function buildOverviewDisplayMap(
  ownerUserId: string,
  rows: readonly SessionRow[],
  metadata: ReadonlyMap<string, ActivityMetadata>,
): Promise<ReadonlyMap<string, DisplayInfo>> {
  const uniqueContexts = new Map<string, z.input<typeof AthenaInvocationContext> | null>();
  for (const row of rows) {
    const context = resolveSessionContext(row, metadata.get(row.id));
    uniqueContexts.set(JSON.stringify(context), context);
  }
  const contextEntries = [...uniqueContexts];
  const resolvedDisplays = await resolveAthenaDisplays(
    ownerUserId,
    contextEntries.map(([, context]) => context),
  );
  // `resolveAthenaDisplays` always returns one entry per input, in order (never a hole), so
  // `resolvedDisplays[index]` is guaranteed defined for every `contextEntries` index here.
  return new Map(
    contextEntries.flatMap(([key], index) => {
      const display = resolvedDisplays[index];
      /* v8 ignore next -- @preserve defensive: see remark above */
      return display ? [[key, display] as const] : [];
    }),
  );
}

/** Project one lane's sessions using pre-resolved summaries. */
function mapLaneSummaries(
  sessions: readonly SessionRow[],
  summariesById: ReadonlyMap<string, SessionSummary>,
): SessionSummary[] {
  // `rows` is the deduped union of every lane's sessions (plus `chats`), and `summaries` maps
  // over exactly `rows` — so every id in any one lane below is guaranteed a `summariesById`
  // entry; `Promise.all` over `summaries` would itself have rejected before reaching here if
  // any one session's summary build had failed.
  return sessions.flatMap((row) => {
    const summary = summariesById.get(row.id);
    /* v8 ignore next -- @preserve defensive: see remark above */
    return summary ? [summary] : [];
  });
}

/** Build grouped personal work and counts without exposing registered-agent rows. */
export async function overview(
  ownerUserId: string,
  query: OverviewQuery = DEFAULT_OVERVIEW_QUERY,
): Promise<z.input<typeof AthenaOverviewOut>> {
  const scope: AthenaWorkScope = { ownerUserId, workspaceId: query.workspaceId };
  const [needsYou, working, finished, chats, counts] = await Promise.all([
    sessionLanePage({
      owner: scope,
      statuses: NEEDS_YOU_STATUSES,
      scope: 'needs_you',
      token: query.needsYouCursor,
      limit: query.limit,
    }),
    sessionLanePage({
      owner: scope,
      statuses: WORKING_STATUSES,
      scope: 'working',
      token: query.workingCursor,
      limit: query.limit,
    }),
    sessionLanePage({
      owner: scope,
      statuses: FINISHED_STATUSES,
      scope: 'finished',
      token: query.finishedCursor,
      limit: query.limit,
    }),
    db
      .select()
      .from(agentSession)
      .where(
        and(
          eq(agentSession.executorKind, 'athena'),
          eq(agentSession.ownerUserId, ownerUserId),
          eq(agentSession.kind, 'chat'),
        ),
      )
      .orderBy(desc(agentSession.createdAt))
      .limit(1),
    pulseCounts(scope),
  ]);
  const rows = [
    ...new Map(
      [...needsYou.sessions, ...working.sessions, ...finished.sessions, ...chats].map((row) => [
        row.id,
        row,
      ]),
    ).values(),
  ];
  const metadata = await metadataBySession(rows.map((row) => row.id));
  const contexts = await buildOverviewDisplayMap(ownerUserId, rows, metadata);
  const summaries = await Promise.all(
    rows.map((row) => {
      const rowMetadata = metadata.get(row.id) ?? { objective: null, context: null };
      const context = resolveSessionContext(row, rowMetadata);
      return personalSummaryFromMetadata(
        ownerUserId,
        row,
        rowMetadata,
        contexts.get(JSON.stringify(context)),
      );
    }),
  );
  const summariesById = new Map(summaries.map((row) => [row.id, row]));
  const current = chats[0] ? summariesById.get(chats[0].id) : undefined;
  return {
    counts,
    currentChat: current ?? null,
    sessions: {
      needsYou: mapLaneSummaries(needsYou.sessions, summariesById),
      working: mapLaneSummaries(working.sessions, summariesById),
      finished: mapLaneSummaries(finished.sessions, summariesById),
    },
    nextCursors: {
      ...(needsYou.nextCursor ? { needsYou: needsYou.nextCursor } : {}),
      ...(working.nextCursor ? { working: working.nextCursor } : {}),
      ...(finished.nextCursor ? { finished: finished.nextCursor } : {}),
    },
  };
}
