/**
 * `@docket/api` — Slack App Home mirroring Hub Attention and Today with zero parallel state.
 *
 * @remarks
 * Every section reads the exact canonical server sources:
 * - Today and Focus strip: `buildHubTodayPayload` (accepted day plan) + active human timer.
 * - Needs you queue: `buildHubNeedsYou` (all 5 item kinds in server urgency order).
 * - Working strip: `buildHubWorking` (sessions, external `next_work` claims, `latticeQueued`).
 * - Since stories: `buildHubSince` and `markHubSinceSeen` (`hub.since_seen_through`).
 *
 * Block Kit view rendering lives in `./app-home-view` and interactive action/modal handling lives
 * in `./app-home-actions`; both are re-exported here as the single App Home entrypoint.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { account, actor, db, hub, integration, task, timeInterval, timeRecord } from '@docket/db';
import type { SlackClient, SlackViewOutput } from '@docket/integrations';
import { localDateString } from '@docket/planning/zoned-time';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { z } from 'zod';

import type { HubTodayOut } from '../../contracts/hub';
import type { HubNeedsYouOut, HubWorkingOut } from '../../contracts/hub-decisions';
import type { HubSinceOut } from '../../contracts/hub-since';
import { listSlackCapabilitiesForOrg } from '../../lib/slack-entitlements';
import { buildHubNeedsYou } from '../../routes/hub-needs-you';
import { buildHubTodayPayload } from '../../routes/hub-today';
import { buildHubWorking } from '../../routes/hub-working';
import { buildHubSince } from '../hub-since';
import { computeDirective, loadDayContext } from '../scheduling/directive-service';
import { loadSchedulingPreferences } from '../scheduling/repository';
import { buildAppHomeView } from './app-home-view';

export { buildAppHomeView } from './app-home-view';
export {
  handleAppHomeAction,
  handleAppHomeModalSubmit,
  type AppHomeActionInput,
  type AppHomeActionResult,
  type AppHomeModalSubmitInput,
  type AppHomeModalSubmitResult,
} from './app-home-actions';

const APP_HOME_TOKEN_TTL_MS = 7 * 24 * 60 * 60_000;
const DEFAULT_NEEDS_YOU_LIMIT = 10;
const DEFAULT_WORKING_LIMIT = 10;
const DEFAULT_SINCE_LIMIT = 5;

/** Slack App Home action IDs emitted on Block Kit controls. */
export const APP_HOME_ACTION_IDS = {
  timerPause: 'docket_home_timer_pause',
  timerDone: 'docket_home_timer_done',
  decisionApprove: 'docket_home_decision_approve',
  decisionReject: 'docket_home_decision_reject',
  reviewAccept: 'docket_home_review_accept',
  reviewReturnOpen: 'docket_home_review_return_open',
  blockedOpen: 'docket_home_blocked_open',
  questionOpen: 'docket_home_question_open',
  contextOpen: 'docket_home_context_open',
  defer: 'docket_home_defer',
  delegateOpen: 'docket_home_delegate_open',
  askAthenaContext: 'docket_home_ask_athena_context',
  sessionStop: 'docket_home_session_stop',
  sinceMarkCaughtUp: 'docket_home_since_mark_caught_up',
} as const;

/** Slack modal callback IDs used by App Home follow-up forms. */
export const APP_HOME_MODAL_IDS = {
  workReply: 'docket_home_work_reply_modal',
  question: 'docket_home_question_modal',
  deferReason: 'docket_home_defer_reason_modal',
  delegate: 'docket_home_delegate_modal',
  contextReply: 'docket_home_context_modal',
} as const;

/** Resolved Docket caller backing an authenticated Slack user in a workspace. */
export interface SlackCaller {
  readonly userId: string;
  readonly organizationId: string;
  readonly actorId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
}

/** Active human timer currently running for a Docket user. */
export interface ActiveUserTimer {
  readonly timeRecordId: string;
  readonly taskId: string | null;
  readonly organizationId: string | null;
  readonly title: string;
  readonly startedAt: Date;
}

/** Compact directive posture card rendered at the top of App Home's Today strip. */
export interface AppHomeDirectiveSummary {
  readonly directiveId: string;
  readonly posture: string;
  readonly reason: string;
  readonly recommendedTitle: string | null;
}

/** Canonical server snapshot rendered into Slack App Home. */
export interface AppHomeSnapshot {
  readonly userId: string;
  readonly date: string;
  readonly timezone: string;
  readonly now: Date;
  readonly activeTimer: ActiveUserTimer | null;
  readonly today: z.input<typeof HubTodayOut>;
  readonly needsYou: z.input<typeof HubNeedsYouOut>;
  readonly working: z.input<typeof HubWorkingOut>;
  readonly since: z.input<typeof HubSinceOut>;
  readonly directive?: AppHomeDirectiveSummary | null;
  readonly athenaEnabled?: boolean;
}

/** Options for loading the canonical App Home snapshot. */
export interface AppHomeBuildOptions {
  readonly now?: Date;
  readonly needsYouLimit?: number;
  readonly workingLimit?: number;
  readonly sinceLimit?: number;
}

/** Options for rendering {@link AppHomeSnapshot} into Slack Block Kit. */
export interface AppHomeViewOptions {
  readonly webOrigin?: string;
  readonly nowMs?: number;
}

/** Input for {@link publishAppHome}. */
export interface PublishAppHomeInput {
  readonly userId: string;
  readonly slackUserId: string;
  readonly slackClient: SlackClient;
  readonly options?: AppHomeBuildOptions;
  readonly webOrigin?: string;
}

const appHomeTokenSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('timer_pause'), userId: z.string(), timeRecordId: z.string() }),
  z.object({ kind: z.literal('timer_done'), userId: z.string(), timeRecordId: z.string() }),
  z.object({
    kind: z.literal('decision'),
    userId: z.string(),
    executorKind: z.enum(['athena', 'registered_agent']),
    organizationId: z.string().nullable(),
    sessionId: z.string(),
    proposalGroupId: z.string(),
    decision: z.enum(['approve', 'reject']),
  }),
  z.object({ kind: z.literal('review_accept'), userId: z.string(), claimId: z.string() }),
  z.object({
    kind: z.literal('work_reply'),
    userId: z.string(),
    claimId: z.string(),
    itemKind: z.enum(['review', 'blocked']),
    title: z.string(),
  }),
  z.object({
    kind: z.literal('question'),
    userId: z.string(),
    elicitationId: z.string(),
    questionText: z.string(),
    specKind: z.string(),
  }),
  z.object({
    kind: z.literal('context_reply'),
    userId: z.string(),
    requestId: z.string(),
    title: z.string(),
  }),
  z.object({
    kind: z.literal('defer'),
    userId: z.string(),
    itemRefJson: z.string(),
    title: z.string(),
    expiresAt: z.string().nullable(),
  }),
  z.object({
    kind: z.literal('delegate'),
    userId: z.string(),
    itemRefJson: z.string(),
    organizationId: z.string(),
    title: z.string(),
  }),
  z.object({
    kind: z.literal('ask_athena_context'),
    userId: z.string(),
    itemRefJson: z.string(),
    organizationId: z.string(),
    title: z.string(),
  }),
  z.object({
    kind: z.literal('session_stop'),
    userId: z.string(),
    executorKind: z.enum(['athena', 'registered_agent']),
    organizationId: z.string().nullable(),
    sessionId: z.string(),
  }),
  z.object({ kind: z.literal('since_seen'), userId: z.string(), through: z.string() }),
]);

/** Signed payload embedded inside App Home buttons and modal `private_metadata`. */
export type AppHomeTokenPayload = z.infer<typeof appHomeTokenSchema>;

function tokenSecret(): string {
  const value = process.env['BETTER_AUTH_SECRET'];
  if (!value) throw new TypeError('BETTER_AUTH_SECRET is required for Slack App Home tokens.');
  return value;
}

function signTokenBody(body: string): string {
  return createHmac('sha256', tokenSecret()).update(body, 'utf8').digest('base64url');
}

/** Sign an expiring, user-scoped Slack App Home action token. */
export function signAppHomeToken(payload: AppHomeTokenPayload, nowMs: number = Date.now()): string {
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: nowMs + APP_HOME_TOKEN_TTL_MS }),
    'utf8',
  ).toString('base64url');
  return `${body}.${signTokenBody(body)}`;
}

/** Verify an App Home action token and return its decoded payload, or `null` when invalid. */
export function verifyAppHomeToken(
  token: string,
  nowMs: number = Date.now(),
): AppHomeTokenPayload | null {
  const [body, supplied] = token.split('.');
  if (!body || !supplied) return null;
  const expected = signTokenBody(body);
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (suppliedBuf.length !== expectedBuf.length || !timingSafeEqual(suppliedBuf, expectedBuf)) {
    return null;
  }
  try {
    const parsed: unknown = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'));
    const timed = z.object({ exp: z.number() }).and(appHomeTokenSchema).safeParse(parsed);
    if (!timed.success || timed.data.exp < nowMs) return null;
    const { exp: _exp, ...payload } = timed.data;
    return payload;
  } catch {
    return null;
  }
}

/**
 * Resolve a Slack `(teamId, slackUserId)` pair to a connected Docket workspace membership.
 *
 * @returns The active Docket user and workspace actor, or `null` when unlinked.
 */
export async function resolveSlackCaller(
  teamId: string,
  slackUserId: string,
): Promise<SlackCaller | null> {
  const [intg] = await db
    .select({ id: integration.id, organizationId: integration.organizationId })
    .from(integration)
    .where(
      and(
        eq(integration.provider, 'slack'),
        eq(integration.status, 'connected'),
        sql`${integration.connection}->>'externalWorkspaceId' = ${teamId}`,
      ),
    )
    .limit(1);
  if (!intg) return null;

  const [acct] = await db
    .select({ userId: account.userId })
    .from(account)
    .where(and(eq(account.providerId, 'slack'), eq(account.accountId, slackUserId)))
    .limit(1);
  if (!acct) return null;

  const [member] = await db
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.userId, acct.userId),
        eq(actor.organizationId, intg.organizationId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!member) return null;

  return {
    userId: acct.userId,
    organizationId: intg.organizationId,
    actorId: member.id,
    integrationId: intg.id,
    teamId,
    slackUserId,
  };
}

/** Load the caller's currently running human timer, if any. */
export async function loadActiveUserTimer(userId: string): Promise<ActiveUserTimer | null> {
  const [row] = await db
    .select({
      timeRecordId: timeRecord.id,
      taskId: timeRecord.taskId,
      recordTitle: timeRecord.title,
      taskTitle: task.title,
      taskOrgId: task.organizationId,
      startedAt: timeInterval.startedAt,
    })
    .from(timeInterval)
    .innerJoin(hub, eq(hub.id, timeInterval.hubId))
    .innerJoin(timeRecord, eq(timeRecord.id, timeInterval.timeRecordId))
    .leftJoin(task, eq(task.id, timeRecord.taskId))
    .where(
      and(
        eq(hub.userId, userId),
        eq(timeInterval.mode, 'human_active'),
        isNull(timeInterval.endedAt),
        isNull(timeInterval.supersededById),
      ),
    )
    .limit(1);
  if (!row) return null;
  return {
    timeRecordId: row.timeRecordId,
    taskId: row.taskId,
    organizationId: row.taskOrgId,
    title: row.taskTitle ?? row.recordTitle,
    startedAt: row.startedAt,
  };
}

async function loadDirectiveSummary(
  hubId: string | undefined,
  userId: string,
  date: string,
  now: Date,
): Promise<AppHomeDirectiveSummary | null> {
  if (!hubId) return null;
  try {
    const context = await loadDayContext(db, { hubId, userId, date });
    const directive = await computeDirective(db, context, { now });
    return {
      directiveId: directive.directiveId,
      posture: directive.posture,
      reason: directive.reason,
      recommendedTitle: directive.recommendedAction?.title ?? null,
    };
  } catch {
    return null;
  }
}

async function resolveAthenaEnabledForUser(userId: string): Promise<boolean> {
  const [membership] = await db
    .select({ organizationId: actor.organizationId })
    .from(actor)
    .where(
      and(
        eq(actor.userId, userId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!membership) return false;
  try {
    const caps = await listSlackCapabilitiesForOrg(membership.organizationId, db);
    return caps.features.athena_assistant;
  } catch {
    return false;
  }
}

/** Load canonical Hub Attention and Today state for one Docket user. */
export async function loadAppHomeSnapshot(
  userId: string,
  options: AppHomeBuildOptions = {},
): Promise<AppHomeSnapshot> {
  const now = options.now ?? new Date();
  const [hubRow] = await db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1);
  const timezone = hubRow ? (await loadSchedulingPreferences(db, hubRow.id)).timezone : 'UTC';
  const date = localDateString(now, timezone);
  const [activeTimer, today, needsYou, working, since, directive, athenaEnabled] =
    await Promise.all([
      loadActiveUserTimer(userId),
      buildHubTodayPayload(userId, date),
      buildHubNeedsYou(userId, options.needsYouLimit ?? DEFAULT_NEEDS_YOU_LIMIT),
      buildHubWorking(userId, options.workingLimit ?? DEFAULT_WORKING_LIMIT),
      buildHubSince(userId, options.sinceLimit ?? DEFAULT_SINCE_LIMIT, now),
      loadDirectiveSummary(hubRow?.id, userId, date, now),
      resolveAthenaEnabledForUser(userId),
    ]);
  return {
    userId,
    date,
    timezone,
    now,
    activeTimer,
    today,
    needsYou,
    working,
    since,
    directive,
    athenaEnabled,
  };
}

/** Load canonical state and publish the user's Slack App Home via `views.publish`. */
export async function publishAppHome(input: PublishAppHomeInput): Promise<SlackViewOutput> {
  const snapshot = await loadAppHomeSnapshot(input.userId, input.options);
  const view = buildAppHomeView(snapshot, {
    ...(input.webOrigin ? { webOrigin: input.webOrigin } : {}),
    nowMs: snapshot.now.getTime(),
  });
  return input.slackClient.viewsPublish({ userId: input.slackUserId, view });
}
