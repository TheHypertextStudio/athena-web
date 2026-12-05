/**
 * `@docket/api` — hub aggregation router (TOP-LEVEL, mounted at `/v1/hub`).
 *
 * @remarks
 * The caller's cross-organization view. Every route resolves the organizations the session user is
 * an active human Actor in and aggregates across them. Read-only projections only — never
 * merges tenant data (fan-out queries per membership, each item carries its own org id).
 */
import { auditEvent, db, event, hub as hubTable, notification } from '@docket/db';
import { HighlightOut, HighlightPatch, HighlightsDayOut } from '../contracts/highlights';
import {
  HubActivityOut,
  HubInboxOut,
  HubPortfolioOut,
  HubSearchOut,
  HubTodayCompleteOut,
  HubTodayOut,
} from '../contracts/hub';
import { HubPreferences } from '@docket/planning/hub-preferences-contract';
import { PersonalWorkViewState } from '@docket/work/work-view-contract';
import { ListQuery } from '../contracts/pagination';
import { StreamPageOut, StreamQuery } from '../contracts/stream';
import { HubDecisionsOut, HubDecisionsQuery, HubWorkingOut } from '../contracts/hub-decisions';
import type { HubPreferences as HubPreferencesValue } from '@docket/planning/hub-preferences-contract';
import { and, asc, desc, eq, inArray, type SQL } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, ConflictError, NotFoundError } from '../error';
import type { JsonRoute } from '../lib/hono-rpc';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { parseStoredDefinitions } from '../lib/stored-definition';
import {
  buildFilterConditions,
  cursorCondition,
  decodeCursor,
  decodeFilter,
  encodeCursor,
  type StreamCursor,
} from '../lib/view-filter-sql';
import { zJson, zParam, zQuery } from '../lib/validate';
import { SearchHttpQuery } from '../search/http';
import { searchWorkspace } from '../search/query';

import { curateHighlight } from '../services/highlights/curate';
import { readActivityDay } from '../services/highlights/read';

import { activeCallerActors, toAuditEventOut, toNotificationOut } from './hub-helpers';
import {
  buildTaskBearingEventVisibility,
  collectVisibilityFilteredPage,
  toStreamEventOut,
} from './stream-helpers';
import { buildHubTodayPayload } from './hub-today';
import { buildHubDecisions } from './hub-decisions';
import { buildHubWorking } from './hub-working';
import { completeTodayItem } from './hub-today-actions';
import { buildHubPortfolioPayload } from './hub-portfolio';

const todayQuery = z.object({ date: z.iso.date() });
/** The day to read; omitted means the caller's current local day. */
const highlightsQuery = z.object({ date: z.iso.date().optional() });
const todayItemParam = z.object({ planItemId: z.string() });
const portfolioQuery = z.object({
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  initiativeId: z.string().optional(),
});

/** A stored preferences row, split into what the current contract accepts and what it does not. */
interface StoredHubPreferences {
  readonly preferences: z.infer<typeof HubPreferences>;
  /** Raw entries that no longer parse, carried so a write can put them back rather than delete them. */
  readonly staleViewState: readonly unknown[];
}

/**
 * Parse a stored preferences row without letting one stale view override take the surface down.
 *
 * @remarks
 * `viewState` entries are `.strict()` objects whose field enums come from the work-view contract, so
 * renaming or removing a field makes every entry that referenced it unparseable. Failing the whole
 * read for that is a bad trade twice over: a person loses preferences that are otherwise intact, and
 * because the write path parses the same row, they cannot overwrite the stale entry to heal
 * themselves. Unparseable entries are dropped and logged; the views they described fall back to
 * their defaults, which is what an absent override already means.
 *
 * Anything wrong outside `viewState` still throws. This repairs a contract that moved underneath
 * stored data, and is not a general tolerance for malformed rows.
 *
 * @param stored - The raw `hub.preferences` JSON value.
 * @param userId - Owning row id, for the log line when an entry is stale.
 * @returns the preferences, carrying only the view overrides that still satisfy the contract.
 * @throws {z.ZodError} when the row is malformed outside `viewState`.
 */
function parseStoredHubPreferences(stored: unknown, userId: string): StoredHubPreferences {
  const direct = HubPreferences.safeParse(stored);
  if (direct.success) return { preferences: direct.data, staleViewState: [] };
  if (typeof stored !== 'object' || stored === null) {
    return { preferences: HubPreferences.parse(stored), staleViewState: [] };
  }
  const candidate: Record<string, unknown> = { ...stored };
  // Only repair when `viewState` is what broke. Taking this path for an unrelated defect logs a
  // stale-entry line naming the wrong column and then throws anyway, pointing a backfill at a
  // column that was fine.
  const viewStateAtFault = direct.error.issues.some((issue) => issue.path[0] === 'viewState');
  if (!viewStateAtFault || !Array.isArray(candidate['viewState'])) {
    return { preferences: HubPreferences.parse(stored), staleViewState: [] };
  }
  const split = parseStoredDefinitions(PersonalWorkViewState, candidate['viewState'], {
    column: 'hub.preferences.viewState',
    rowId: userId,
  });
  return {
    preferences: HubPreferences.parse({ ...candidate, viewState: split.kept }),
    staleViewState: split.stale,
  };
}

/** Read the caller-owned Hub row or existence-hide the missing personal root. */
async function readHubPreferences(userId: string): Promise<z.infer<typeof HubPreferences>> {
  const rows = await db
    .select({ preferences: hubTable.preferences })
    .from(hubTable)
    .where(eq(hubTable.userId, userId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Hub not found');
  return parseStoredHubPreferences(row.preferences, userId).preferences;
}

/** Deep-merge nested preference groups so a focused patch cannot erase sibling settings. */
export function mergeHubPreferences(
  current: z.infer<typeof HubPreferences>,
  patch: z.infer<typeof HubPreferences>,
): z.infer<typeof HubPreferences> {
  return {
    ...current,
    ...patch,
    ...(patch.digest ? { digest: { ...current.digest, ...patch.digest } } : {}),
    ...(patch.proactive ? { proactive: { ...current.proactive, ...patch.proactive } } : {}),
    ...(patch.calendar ? { calendar: { ...current.calendar, ...patch.calendar } } : {}),
    ...(patch.athena ? { athena: { ...current.athena, ...patch.athena } } : {}),
    ...(patch.composer ? { composer: { ...current.composer, ...patch.composer } } : {}),
  };
}
/** Resolve Hub activity's public raw-ID cursor to its internal `(createdAt, id)` keyset position. */
async function resolveHubActivityCursor(
  cursorId: string | undefined,
  organizationIds: string[],
): Promise<StreamCursor | null> {
  if (!cursorId) return null;
  const [row] = await db
    .select({ occurredAt: auditEvent.createdAt, id: auditEvent.id })
    .from(auditEvent)
    .where(and(eq(auditEvent.id, cursorId), inArray(auditEvent.organizationId, organizationIds)))
    .limit(1);
  return row ?? null;
}

/** Named RPC schema that preserves the canonical Hub preferences type in declarations. */
export type HubPreferenceRoutes = JsonRoute<
  'get',
  '/preferences',
  Record<never, never>,
  Record<never, never>,
  HubPreferencesValue
> &
  JsonRoute<
    'patch',
    '/preferences',
    { json: HubPreferencesValue },
    { json: HubPreferencesValue },
    HubPreferencesValue
  >;

const hubPreferenceRoutes: Hono<AppEnv, HubPreferenceRoutes> = new Hono<AppEnv>()
  .get(
    '/preferences',
    apiDoc({
      tag: 'Hub',
      summary: 'Get Hub preferences',
      response: HubPreferences,
      description:
        "Return the signed-in person's Hub preferences, including unified-calendar layout and creation defaults.",
    }),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      return ok(c, HubPreferences, await readHubPreferences(session.user.id));
    },
  )
  .patch(
    '/preferences',
    apiDoc({
      tag: 'Hub',
      summary: 'Update Hub preferences',
      response: HubPreferences,
      description:
        'Patch the signed-in user personal Hub preferences. Nested groups are deep-merged, so focused updates preserve sibling calendar, digest, Athena, and proactive settings.',
    }),
    zJson(HubPreferences),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const patch = c.req.valid('json');
      const preferences = await db.transaction(async (tx) => {
        const currentRows = await tx
          .select({ preferences: hubTable.preferences })
          .from(hubTable)
          .where(eq(hubTable.userId, session.user.id))
          .limit(1)
          .for('update');
        const current = currentRows[0];
        if (!current) throw new NotFoundError('Hub not found');
        const stored = parseStoredHubPreferences(current.preferences, session.user.id);
        const merged = mergeHubPreferences(stored.preferences, patch);
        // Entries the current contract cannot read are written back untouched. Dropping them here
        // would turn a lenient read into deletion: `viewState` replaces the stored column whole, so
        // the first unrelated write — a theme change — would erase every override that referenced a
        // field a deploy had renamed, and the log deliberately never carries the values.
        const preserved =
          stored.staleViewState.length === 0
            ? merged
            : { ...merged, viewState: [...(merged.viewState ?? []), ...stored.staleViewState] };
        const rows = await tx
          .update(hubTable)
          // Zod's inferred preferences shape is accepted by the stored Hub preferences column.
          .set({ preferences: preserved as typeof merged })
          .where(eq(hubTable.userId, session.user.id))
          .returning({ preferences: hubTable.preferences });
        const updated = rows[0];
        /* v8 ignore next -- @preserve the locked caller-owned Hub row exists */
        if (!updated) throw new NotFoundError('Hub not found');
        return parseStoredHubPreferences(updated.preferences, session.user.id).preferences;
      });
      return ok(c, HubPreferences, preferences);
    },
  );

/** Hub router: cross-org `today`, `inbox`, `activity`, `portfolio`, and `search` surfaces. */
const hubRouter = new Hono<AppEnv>()
  .route('/', hubPreferenceRoutes)
  .post(
    '/today/items/:planItemId/complete',
    apiDoc({
      tag: 'Hub',
      summary: 'Complete one accepted Today item',
      response: HubTodayCompleteOut,
      description:
        "Complete the task referenced by one caller-owned Today item and mark the item done. Docket selects the team's completed workflow state. The caller must still be an active member with `contribute` access in the task's organization. The task and Today item change together or neither changes. The request needs only `planItemId`.",
    }),
    zParam(todayItemParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { planItemId } = c.req.valid('param');
      return ok(c, HubTodayCompleteOut, await completeTodayItem(session.user.id, planItemId));
    },
  )
  .get(
    '/today',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the cross-org today view',
      response: HubTodayOut,
      description: `Return the signed-in person's Today view across every organization they can access for the required \`date\`. The response contains the accepted daily plan; its \`unplanned\`, \`active\`, or \`cleared\` state; a finite Now/After focus sequence; up to four project or initiative status stories; and up to three feasible momentum suggestions.

Every returned task, project, and initiative is filtered through the caller's current resource access. Due work stays in \`needsAttention\` until the caller explicitly accepts it into the daily plan. Docket ranks results deterministically and does not invent project facts.`,
    }),
    zQuery(todayQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date } = c.req.valid('query');
      return ok(c, HubTodayOut, await buildHubTodayPayload(session.user.id, date));
    },
  )
  .get(
    '/decisions',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the cross-org decision queue',
      response: HubDecisionsOut,
      description: `Return every pending agent proposal group the caller can decide, across their personal Athena and every workspace they belong to, longest-waiting first. Each decision carries the literal proposed actions plus the context to decide without opening the session: the asking agent, the Task it is bound to when the caller can see it, who started the work, the agent's most recent words, and what it was doing when it paused.

The queue applies the same rules as the decision routes, so it never lists a decision the caller cannot make: Athena sessions appear only to their owner, and registered-agent sessions appear only to members holding \`assign\` in the owning workspace who can also see the bound Task. Decide through the route named by \`executorKind\`. \`limit\` caps the returned decisions; \`total\` counts all of them. This operation requires a Docket session.`,
    }),
    zQuery(HubDecisionsQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubDecisionsOut, await buildHubDecisions(session.user.id, limit));
    },
  )
  .get(
    '/working',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the agents working across workspaces',
      response: HubWorkingOut,
      description: `Return every agent session that is pending, running, or waiting on a question, across the caller's personal Athena and every workspace they belong to, most recently active first. Each item names the agent, the Task it works on when the caller can see it, and the one-line step it last reported.

Visibility matches session delivery: Athena sessions appear only to their owner, registered-agent sessions to members of the owning workspace, and a task-bound session only while its Task is visible. \`limit\` caps the returned sessions; \`total\` counts all of them. This operation requires a Docket session.`,
    }),
    zQuery(HubDecisionsQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { limit } = c.req.valid('query');
      return ok(c, HubWorkingOut, await buildHubWorking(session.user.id, limit));
    },
  )
  .get(
    '/inbox',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the cross-org inbox',
      response: HubInboxOut,
      description: `Return the caller's notifications across all of their organizations, newest first. Each item includes its originating \`organizationId\`. This operation has no filters; use \`GET /v1/me/notifications\` when you need to narrow the feed.

Read-only; session-only, no capability. 401 when unauthenticated. To mutate read state use the \`/v1/me/notifications/*\` read/act endpoints. Related: \`/hub/today\` surfaces the unread *count* in \`needsAttention.inbox\`.`,
    }),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const rows = await db
        .select()
        .from(notification)
        .where(eq(notification.userId, session.user.id))
        .orderBy(desc(notification.createdAt));
      return ok(c, HubInboxOut, { items: rows.map(toNotificationOut) });
    },
  )
  .get(
    '/activity',
    apiDoc({
      tag: 'Hub',
      summary: 'List cross-org activity',
      response: HubActivityOut,
      description: `Return the caller's audit feed across every organization where they are an active member. Results are ordered by \`createdAt\` according to \`order=asc|desc\` and limited by \`limit\`. A caller with no organization memberships receives an empty list.

When another page is available, the response includes an opaque \`nextCursor\`. Pass that value as \`cursor\` without modifying it. This read-only operation requires a Docket session but no workspace capability. It differs from \`/hub/stream\`, which contains personalized events that directly concern the caller.`,
    }),
    zQuery(ListQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { cursor, limit, order } = c.req.valid('query');
      const callers = await activeCallerActors(session.user.id);
      const orgIds = [...new Set(callers.map((caller) => caller.organizationId))];
      if (orgIds.length === 0) return ok(c, HubActivityOut, { items: [] });
      const activityCursor = await resolveHubActivityCursor(cursor, orgIds);
      const orderBy =
        order === 'asc'
          ? [asc(auditEvent.createdAt), asc(auditEvent.id)]
          : [desc(auditEvent.createdAt), desc(auditEvent.id)];
      const visibility = await buildTaskBearingEventVisibility(
        callers.map((caller) => ({ organizationId: caller.organizationId, actorId: caller.id })),
      );
      const { items: page, hasMore } = await collectVisibilityFilteredPage<
        typeof auditEvent.$inferSelect,
        StreamCursor
      >({
        limit,
        initialCursor: activityCursor,
        cursorOf: (row) => ({ occurredAt: row.createdAt, id: row.id }),
        fetch: (after, pageLimit) =>
          db
            .select()
            .from(auditEvent)
            .where(
              and(
                inArray(auditEvent.organizationId, orgIds),
                ...(after
                  ? [cursorCondition(after, order, auditEvent.createdAt, auditEvent.id)]
                  : []),
              ),
            )
            .orderBy(...orderBy)
            .limit(pageLimit),
        filter: (rows) => visibility.filterAuditEvents(rows),
      });
      const last = page[page.length - 1];
      return ok(c, HubActivityOut, {
        items: page.map(toAuditEventOut),
        ...(hasMore && last ? { nextCursor: last.id } : {}),
      });
    },
  )
  .get(
    '/stream',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the cross-org activity stream',
      response: StreamPageOut,
      description: `Return the complete event timeline across every workspace the caller belongs to. This is a context-wide history rather than a personalized attention queue: every event in the caller's active workspace set is eligible, whether or not it names the caller as a recipient. Each event retains its organization id so workspace boundaries remain explicit, and \`actorIsViewer\` identifies actions performed by the caller without name matching.

\`filter\`, \`system\`, \`kind\`, and \`entityKind\` narrow the results. The response returns an opaque \`nextCursor\` only when another page exists; keep the same filters when continuing. \`order=asc|desc\` controls the sort direction. A caller with no workspace memberships receives an empty page. This operation requires a Docket session.`,
    }),
    zQuery(StreamQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const q = c.req.valid('query');
      const callers = await activeCallerActors(session.user.id);
      const orgIds = [...new Set(callers.map((caller) => caller.organizationId))];
      if (orgIds.length === 0) return ok(c, StreamPageOut, { items: [] });
      const viewerActorIds = new Set(callers.map((caller) => caller.id));

      const conds: SQL[] = [
        inArray(event.organizationId, orgIds),
        ...buildFilterConditions(decodeFilter(q.filter)),
      ];
      if (q.system) conds.push(eq(event.sourceSystem, q.system));
      if (q.kind) conds.push(eq(event.kind, q.kind));
      if (q.entityKind) conds.push(eq(event.entityKind, q.entityKind));
      const cursor = decodeCursor(q.cursor);
      if (cursor) conds.push(cursorCondition(cursor, q.order));

      const orderBy =
        q.order === 'asc'
          ? [asc(event.occurredAt), asc(event.id)]
          : [desc(event.occurredAt), desc(event.id)];

      const visibility = await buildTaskBearingEventVisibility(
        callers.map((caller) => ({ organizationId: caller.organizationId, actorId: caller.id })),
      );
      const { items: page, hasMore } = await collectVisibilityFilteredPage<
        typeof event.$inferSelect,
        StreamCursor
      >({
        limit: q.limit,
        initialCursor: cursor,
        cursorOf: (row) => ({ occurredAt: row.occurredAt, id: row.id }),
        fetch: (after, pageLimit) =>
          db
            .select()
            .from(event)
            .where(and(...conds, ...(after ? [cursorCondition(after, q.order)] : [])))
            .orderBy(...orderBy)
            .limit(pageLimit),
        filter: (rows) => visibility.filterStreamEvents(rows),
      });
      const last = page[page.length - 1];
      return ok(c, StreamPageOut, {
        items: page.map((row) => toStreamEventOut(row, null, viewerActorIds)),
        ...(hasMore && last ? { nextCursor: encodeCursor(last.occurredAt, last.id) } : {}),
      });
    },
  )
  .get(
    '/portfolio',
    apiDoc({
      tag: 'Hub',
      summary: 'Get the cross-org portfolio',
      response: HubPortfolioOut,
      description: `Return the caller's portfolio timeline across organizations. Each organization contains program lanes, project bars, and project milestones. Projects without a program appear as \`unassigned\`. Use ISO \`from\` and \`to\` dates to set the window, or \`initiativeId\` to include only one initiative's projects.

Every timeline item retains its \`organizationId\`; data from separate organizations is never combined into one roll-up. This is a session-only read. Use \`/hub/today\` for the caller's day instead of the multi-week portfolio.`,
    }),
    zQuery(portfolioQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { from, to, initiativeId } = c.req.valid('query');
      return ok(
        c,
        HubPortfolioOut,
        await buildHubPortfolioPayload(session.user.id, from, to, initiativeId),
      );
    },
  )
  .get(
    '/search',
    apiDoc({
      tag: 'Hub',
      summary: 'Search across orgs',
      response: HubSearchOut,
      description: `Search work across the caller's active organization memberships and personal records. Each \`SearchResult\` includes its route, family, kind, snippet, source, subject, and filter facets. Results never include records the caller cannot currently access.`,
    }),
    zQuery(SearchHttpQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const params = c.req.valid('query');
      return ok(
        c,
        HubSearchOut,
        await searchWorkspace({
          scope: 'hub',
          caller: { kind: 'user', userId: session.user.id },
          activeOrgId: params.activeOrgId ?? null,
          params,
          signal: c.req.raw.signal,
        }),
      );
    },
  )
  .get(
    '/highlights',
    apiDoc({
      tag: 'Hub',
      summary: 'Get a narrated day',
      response: HighlightsDayOut,
      description: `Return the caller's activity for one local day, grouped by subject into narrated episodes. Several events for the same subject on the same day become one episode. Each entry includes its sentence, whether the caller edited or kept it, and the source events.

\`sources\` reports the state of each connected source, which distinguishes an unavailable source from a source with no activity. The day is built separately, so \`status\` may be \`pending\`, \`empty\`, or complete while individual narration is still \`generating\`. \`date\` defaults to the caller's current local day and cannot be in the future.`,
    }),
    zQuery(highlightsQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date } = c.req.valid('query');
      // A future day is refused by the builder rather than here, so the agent tool that reads the
      // same payload cannot answer a question the route would have declined.
      return ok(c, HighlightsDayOut, await readActivityDay(session.user.id, date, new Date()));
    },
  )
  .patch(
    '/highlights/:highlightId',
    apiDoc({
      tag: 'Hub',
      summary: 'Change what a highlight says',
      response: HighlightOut,
      description: `Drop a highlight from the day, restore it, or replace its sentence with the caller's own. One route covers all three because they are one act from the caller's side: deciding what their day says.

The activity log itself is append-only and is never touched here — only the narration and the keep decision move. Dropping keeps the entry as a record rather than deleting it, so the choice stays reversible. Sending \`narration: null\` reverts to the generated sentence; an empty string is rejected, since removing a line is what dropping is for.

Session-only, no capability. A highlight belonging to another caller answers 404 rather than 403, so the route reveals nothing about days that are not the caller's.`,
    }),
    zJson(HighlightPatch),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const patch = c.req.valid('json');
      if (patch.narration?.trim() === '') {
        throw new ConflictError(
          'A highlight needs something to say. Drop it instead.',
          'validation_error',
        );
      }
      return ok(
        c,
        HighlightOut,
        await curateHighlight(session.user.id, c.req.param('highlightId'), patch, new Date()),
      );
    },
  );

export default hubRouter;
