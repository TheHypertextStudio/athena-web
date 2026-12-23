/**
 * Shared constants, Zod schemas, cursor codecs, and ownership helpers for personal Athena routes.
 */
import { agentSession, db, type sessionActivity } from '@docket/db';
import { ApprovalDecision, type AthenaInvocationContext } from '@docket/athena/agent-contract';
import { and, eq } from 'drizzle-orm';
import type { Context } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../../context';
import { AuthError, NotFoundError } from '../../error';
import type { SessionRow } from '../agent-session-helpers';

/** SSE live-tail poll cadence (DB-backed and restart-safe). */
export const STREAM_POLL_MS = 750;
/** SSE heartbeat cadence for idle proxy connections. */
export const STREAM_HEARTBEAT_MS = 15_000;
/** Default and maximum number of sessions returned in each independent overview lane. */
export const OVERVIEW_LANE_LIMIT = 50;
/** Default and maximum number of visible activities returned in one history window. */
export const ACTIVITY_HISTORY_LIMIT = 100;

/** Session statuses grouped under the "Needs you" overview lane. */
export const NEEDS_YOU_STATUSES = ['awaiting_input', 'awaiting_approval'] as const;
/** Session statuses grouped under the "Working" overview lane. */
export const WORKING_STATUSES = ['pending', 'running'] as const;
/** Session statuses grouped under the "Finished" overview lane. */
export const FINISHED_STATUSES = ['completed', 'failed', 'canceled'] as const;

/** Route params for proposal-group decisions. */
export const groupParam = z.object({ id: z.string(), groupId: z.string() });

/** Optional activity decision scope. */
export const activityDecisionBody = z.object({
  decision: ApprovalDecision,
  scope: z.enum(['this', 'all_in_session']).optional(),
});

/** Supported lane scopes for opaque Athena history pagination cursors. */
export type HistoryCursorScope = 'needs_you' | 'working' | 'finished' | 'activity';

/** Decoded `(createdAt, id)` keyset position for one history lane. */
export interface HistoryCursor {
  readonly createdAt: Date;
  readonly id: string;
}

/** Encode one lane-bound `(createdAt, id)` history position as an opaque token. */
export function encodeHistoryCursor(
  scope: HistoryCursorScope,
  createdAt: Date,
  id: string,
): string {
  return Buffer.from(`${scope}|${createdAt.toISOString()}|${id}`, 'utf8').toString('base64url');
}

/** Decode only a structurally valid cursor issued for the expected history lane. */
export function decodeHistoryCursor(
  token: string | undefined,
  expectedScope: HistoryCursorScope,
): HistoryCursor | null {
  if (!token || !/^[A-Za-z0-9_-]+$/.test(token)) return null;
  try {
    const parts = Buffer.from(token, 'base64url').toString('utf8').split('|');
    if (parts.length !== 3) return null;
    const [scope, rawCreatedAt, id] = parts;
    if (scope !== expectedScope || !rawCreatedAt || !id) return null;
    const createdAt = new Date(rawCreatedAt);
    if (Number.isNaN(createdAt.getTime()) || createdAt.toISOString() !== rawCreatedAt) return null;
    return { createdAt, id };
  } catch {
    // Nothing in the try block above can actually throw: `token` is pre-filtered to the
    // base64url alphabet, `Buffer.from(...).toString('utf8')` never throws for any input, and
    // `new Date(...)` returns Invalid Date rather than throwing. Kept as a guard against a
    // future change to this function, not because today's code can reach it.
    /* v8 ignore next -- @preserve defensive: see remark above */
    return null;
  }
}

/** Validate that an opaque cursor belongs to the lane where it is being consumed. */
export function historyCursorSchema(scope: HistoryCursorScope) {
  return z
    .string()
    .refine((token) => decodeHistoryCursor(token, scope) !== null, 'Invalid pagination cursor');
}

/** Independent cursor inputs for the three bounded overview lanes. */
export const overviewQuery = z.object({
  workspaceId: z.string().min(1).optional().describe('Only work started in this workspace.'),
  limit: z.coerce.number().int().min(1).max(OVERVIEW_LANE_LIMIT).default(OVERVIEW_LANE_LIMIT),
  needsYouCursor: historyCursorSchema('needs_you').optional(),
  workingCursor: historyCursorSchema('working').optional(),
  finishedCursor: historyCursorSchema('finished').optional(),
});

/** Parsed query parameters for personal Athena overview endpoints. */
export type OverviewQuery = z.infer<typeof overviewQuery>;

/** Backward-history query shared by detail and the JSON activity endpoint. */
export const activityHistoryQuery = z.object({
  cursor: historyCursorSchema('activity').optional(),
  limit: z.coerce.number().int().min(1).max(ACTIVITY_HISTORY_LIMIT).default(ACTIVITY_HISTORY_LIMIT),
});

/** Parsed query parameters for session activity history endpoints. */
export type ActivityHistoryQuery = z.infer<typeof activityHistoryQuery>;

/** Default overview query values when no query parameters are supplied. */
export const DEFAULT_OVERVIEW_QUERY = overviewQuery.parse({});
/** Default activity history query values when no query parameters are supplied. */
export const DEFAULT_ACTIVITY_QUERY = activityHistoryQuery.parse({});

/** Bounded session objective and invocation context derived from activity rows. */
export interface ActivityMetadata {
  readonly objective: string | null;
  readonly context: z.input<typeof AthenaInvocationContext> | null;
  /** The assignment this session is the latest run of. */
  readonly assignmentId?: string | undefined;
}

/** One keyset page of visible session activity rows plus optional continuation token. */
export interface ActivityHistoryPage {
  readonly activities: readonly (typeof sessionActivity.$inferSelect)[];
  readonly nextCursor?: string | undefined;
}

/** Timestamp/id cursor for incremental session activity reads. */
export interface ActivityCursor {
  readonly createdAt: Date;
  readonly id: string;
}

/** One bounded page of personal Athena sessions for a single overview lane. */
export interface SessionLanePage {
  readonly sessions: readonly SessionRow[];
  readonly nextCursor?: string | undefined;
}

/** Return the request-authenticated owner id; bodies never participate in ownership. */
export function requestOwner(c: Context<AppEnv>): string {
  const userId = c.get('session')?.user.id;
  if (!userId) throw new AuthError();
  return userId;
}

/** Load one personal Athena session by persisted owner, hiding every mismatch. */
export async function loadOwnedSession(ownerUserId: string, id: string): Promise<SessionRow> {
  const rows = await db
    .select()
    .from(agentSession)
    .where(
      and(
        eq(agentSession.id, id),
        eq(agentSession.executorKind, 'athena'),
        eq(agentSession.ownerUserId, ownerUserId),
      ),
    )
    .limit(1);
  if (!rows[0]) throw new NotFoundError('Session not found');
  return rows[0];
}

/** Product queue grouping for durable lifecycle states. */
export function queueState(status: SessionRow['status']): 'needs_you' | 'working' | 'finished' {
  if (status === 'awaiting_input' || status === 'awaiting_approval') return 'needs_you';
  if (status === 'pending' || status === 'running') return 'working';
  return 'finished';
}
