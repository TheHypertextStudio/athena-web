/**
 * `@docket/api` — signed inline action tokens and handlers for Slack link unfurl cards.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';

import { account, actor, dailyPlanItem, db, hub, task, type Database } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import { z } from 'zod';

import { resolveTaskStatus } from '../../lib/work-status';
import { assertTaskCapability, buildTaskViewFilter } from '../../routes/task-helpers';
import { createTimeRecord } from '../../time/service';
import { enqueueSearchUpsert } from '../../search/write-through';

const UNFURL_CONTROL_TTL_MS = 7 * 24 * 60 * 60_000;

/** Supported inline action verbs on public Task unfurl cards. */
export type UnfurlActionKind = 'assign_to_me' | 'change_status' | 'add_to_today' | 'start_timer';

const unfurlControlSchema = z.object({
  kind: z.enum(['assign_to_me', 'change_status', 'add_to_today', 'start_timer']),
  organizationId: z.string().min(1),
  recordKind: z.enum([
    'task',
    'project',
    'cycle',
    'initiative',
    'program',
    'milestone',
    'deliverable',
    'view',
  ]),
  recordId: z.string().min(1),
  slackTeamId: z.string().min(1),
  channelId: z.string().min(1),
  messageTs: z.string().min(1),
});

/** Verified payload carried inside an inline Slack unfurl action token. */
export type UnfurlActionTokenPayload = z.infer<typeof unfurlControlSchema>;

/** Input to {@link handleUnfurlAction}. */
export interface HandleUnfurlActionInput {
  readonly token: string;
  readonly slackTeamId: string;
  readonly slackUserId: string;
  readonly channelId: string;
  readonly selectedStatusKey?: string;
  readonly database?: Database;
  readonly nowMs?: number;
}

/** Application-owned outcome returned by {@link handleUnfurlAction}. */
export interface HandleUnfurlActionResult {
  readonly ok: boolean;
  readonly action?: UnfurlActionKind;
  readonly error?: 'invalid_token' | 'unlinked_user' | 'forbidden' | 'not_found' | 'invalid_input';
  readonly message: string;
}

interface ResolvedSlackCaller {
  readonly userId: string;
  readonly actorId: string;
}

function controlSecret(): string {
  const value = process.env['BETTER_AUTH_SECRET'];
  if (!value) throw new TypeError('BETTER_AUTH_SECRET is required for Slack unfurl controls.');
  return value;
}

function computeSignature(body: string): string {
  return createHmac('sha256', controlSecret()).update(body).digest('base64url');
}

/**
 * Sign an expiring, workspace- and record-scoped inline unfurl action token.
 *
 * @param payload - Action scope bound to one Slack message and Docket record.
 * @param nowMs - Optional clock override for deterministic tests.
 * @returns Opaque signed token string for Block Kit `value` fields.
 */
export function signUnfurlActionToken(
  payload: UnfurlActionTokenPayload,
  nowMs: number = Date.now(),
): string {
  const body = Buffer.from(
    JSON.stringify({ ...payload, exp: nowMs + UNFURL_CONTROL_TTL_MS }),
    'utf8',
  ).toString('base64url');
  return `${body}.${computeSignature(body)}`;
}

/**
 * Verify an inline unfurl action token without trusting Slack-supplied identifiers.
 *
 * @param token - Raw token returned in a Block Kit interaction payload.
 * @param nowMs - Optional clock override for deterministic tests.
 * @returns Decoded payload when authentic and unexpired, otherwise `null`.
 */
export function verifyUnfurlActionToken(
  token: string,
  nowMs: number = Date.now(),
): UnfurlActionTokenPayload | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [body, supplied] = parts;
  if (!body || !supplied) return null;
  const expected = computeSignature(body);
  const suppliedBuf = Buffer.from(supplied, 'utf8');
  const expectedBuf = Buffer.from(expected, 'utf8');
  if (suppliedBuf.length !== expectedBuf.length || !timingSafeEqual(suppliedBuf, expectedBuf)) {
    return null;
  }
  try {
    const decoded = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')) as unknown;
    const parsed = z.object({ exp: z.number() }).and(unfurlControlSchema).safeParse(decoded);
    if (!parsed.success || parsed.data.exp < nowMs) return null;
    const { exp: _exp, ...control } = parsed.data;
    return control;
  } catch {
    return null;
  }
}

async function resolveSlackCaller(
  database: Database,
  orgId: string,
  slackUserId: string,
): Promise<ResolvedSlackCaller | null> {
  const [row] = await database
    .select({ userId: account.userId, actorId: actor.id })
    .from(account)
    .innerJoin(
      actor,
      and(
        eq(actor.userId, account.userId),
        eq(actor.organizationId, orgId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .where(and(eq(account.providerId, 'slack'), eq(account.accountId, slackUserId)))
    .limit(1);
  return row ?? null;
}

async function addTaskToToday(
  database: Database,
  userId: string,
  orgId: string,
  taskId: string,
  nowMs: number,
): Promise<void> {
  const [hubRow] = await database
    .select({ id: hub.id })
    .from(hub)
    .where(eq(hub.userId, userId))
    .limit(1);
  if (!hubRow) throw new Error('User Hub not found');
  const today = new Date(nowMs).toISOString().slice(0, 10);
  const [existing] = await database
    .select({ id: dailyPlanItem.id })
    .from(dailyPlanItem)
    .where(
      and(
        eq(dailyPlanItem.hubId, hubRow.id),
        eq(dailyPlanItem.date, today),
        eq(dailyPlanItem.refTaskId, taskId),
      ),
    )
    .limit(1);
  if (existing) return;
  await database.insert(dailyPlanItem).values({
    hubId: hubRow.id,
    date: today,
    refOrganizationId: orgId,
    refTaskId: taskId,
  });
}

async function applyAssignAction(
  token: UnfurlActionTokenPayload,
  taskRow: typeof task.$inferSelect,
  caller: ResolvedSlackCaller,
  database: Database,
): Promise<HandleUnfurlActionResult> {
  await assertTaskCapability(token.organizationId, caller.actorId, taskRow, 'assign', database);
  await database.update(task).set({ assigneeId: caller.actorId }).where(eq(task.id, taskRow.id));
  await enqueueSearchUpsert(token.organizationId, 'task', taskRow.id);
  return { ok: true, action: 'assign_to_me', message: 'Assigned this task to you.' };
}

async function applyStatusAction(
  token: UnfurlActionTokenPayload,
  taskRow: typeof task.$inferSelect,
  caller: ResolvedSlackCaller,
  selectedStatusKey: string | undefined,
  database: Database,
): Promise<HandleUnfurlActionResult> {
  if (!selectedStatusKey) {
    return {
      ok: false,
      action: 'change_status',
      error: 'invalid_input',
      message: 'Choose a status before updating this task.',
    };
  }
  await assertTaskCapability(token.organizationId, caller.actorId, taskRow, 'contribute', database);
  const transition = await resolveTaskStatus(
    token.organizationId,
    taskRow.teamId,
    selectedStatusKey,
    'state',
    database,
  );
  await database
    .update(task)
    .set({
      state: transition.state,
      statusId: transition.statusId,
      completedAt: transition.completedAt,
      canceledAt: transition.canceledAt,
    })
    .where(eq(task.id, taskRow.id));
  await enqueueSearchUpsert(token.organizationId, 'task', taskRow.id);
  return { ok: true, action: 'change_status', message: `Updated status to ${transition.state}.` };
}

async function applyPersonalAction(
  token: UnfurlActionTokenPayload,
  taskRow: typeof task.$inferSelect,
  caller: ResolvedSlackCaller,
  database: Database,
  nowMs: number,
): Promise<HandleUnfurlActionResult> {
  const canView = await buildTaskViewFilter(token.organizationId, caller.actorId, database);
  if (!canView(taskRow)) {
    return {
      ok: false,
      action: token.kind,
      error: 'forbidden',
      message: 'You do not have permission to act on this task.',
    };
  }
  if (token.kind === 'add_to_today') {
    await addTaskToToday(database, caller.userId, token.organizationId, taskRow.id, nowMs);
    return { ok: true, action: 'add_to_today', message: 'Added this task to Today.' };
  }
  await createTimeRecord(caller.userId, {
    startNow: true,
    context: { taskId: taskRow.id, organizationId: token.organizationId, label: taskRow.title },
  });
  return { ok: true, action: 'start_timer', message: 'Started a timer on this task.' };
}

async function executeTaskUnfurlAction(
  token: UnfurlActionTokenPayload,
  caller: ResolvedSlackCaller,
  selectedStatusKey: string | undefined,
  database: Database,
  nowMs: number,
): Promise<HandleUnfurlActionResult> {
  const [taskRow] = await database
    .select()
    .from(task)
    .where(
      and(
        eq(task.id, token.recordId),
        eq(task.organizationId, token.organizationId),
        isNull(task.archivedAt),
      ),
    )
    .limit(1);
  if (!taskRow) {
    return { ok: false, action: token.kind, error: 'not_found', message: 'Task not found.' };
  }
  try {
    if (token.kind === 'assign_to_me') {
      return await applyAssignAction(token, taskRow, caller, database);
    }
    if (token.kind === 'change_status') {
      return await applyStatusAction(token, taskRow, caller, selectedStatusKey, database);
    }
    return await applyPersonalAction(token, taskRow, caller, database, nowMs);
  } catch {
    return {
      ok: false,
      action: token.kind,
      error: 'forbidden',
      message: 'You do not have permission to perform this action in Docket.',
    };
  }
}

/**
 * Verify a signed inline unfurl action token and current Docket permissions before mutating.
 *
 * @param input - Token, Slack acting user/team context, and optional status selection.
 * @returns Application-owned confirmation or error result safe to show ephemerally in Slack.
 */
export async function handleUnfurlAction(
  input: HandleUnfurlActionInput,
): Promise<HandleUnfurlActionResult> {
  const nowMs = input.nowMs ?? Date.now();
  const payload = verifyUnfurlActionToken(input.token, nowMs);
  if (payload?.slackTeamId !== input.slackTeamId || payload.channelId !== input.channelId) {
    return {
      ok: false,
      error: 'invalid_token',
      message: payload
        ? 'This preview action does not match the Slack channel.'
        : 'This preview action expired or is no longer valid.',
    };
  }
  if (payload.recordKind !== 'task') {
    return {
      ok: false,
      error: 'invalid_input',
      message: 'This action is only available for tasks.',
    };
  }
  const database = input.database ?? db;
  const caller = await resolveSlackCaller(database, payload.organizationId, input.slackUserId);
  if (!caller) {
    return {
      ok: false,
      action: payload.kind,
      error: 'unlinked_user',
      message: 'Connect your Slack account in Docket Settings to run actions from previews.',
    };
  }
  return executeTaskUnfurlAction(payload, caller, input.selectedStatusKey, database, nowMs);
}
