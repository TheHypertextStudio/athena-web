/**
 * `@docket/api` — canonical Hub-scoped `plan_day` mode dispatch (`read`, `propose`, `save_draft`,
 * `confirm`, `defer`, `undo_defer`).
 */
import { dailyPlanDay, db } from '@docket/db';
import { DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import { and, eq } from 'drizzle-orm';

import { ValidationError } from '../error';
import { buildDayRead } from '../routes/daily-plan-day-read';
import { buildDailyProposal } from '../routes/daily-plan-proposal';
import {
  confirmDailyPlanDraft,
  deferDayTask,
  saveDailyDayDraft,
  undoDayDeferral,
} from '../services/daily-plan/service';
import type { DeferralReason } from '../services/task-deferral';
import type { McpContext } from './auth';
import { planningPatterns } from './plan-patterns';
import { jsonResult } from './result';
import { requireScope } from './scope';

/** Task deferral arguments for a canonical `plan_day` invocation. */
export interface CanonicalPlanDayDeferInput {
  readonly taskId: string;
  readonly organizationId?: string | undefined;
  readonly targetDate?: string | undefined;
  readonly reason?: DeferralReason | string | undefined;
}

/** Input payload for canonical `plan_day` modes. */
export interface CanonicalPlanDayInput {
  readonly orgId?: string | undefined;
  readonly date: string;
  readonly mode?:
    'read' | 'propose' | 'save_draft' | 'confirm' | 'defer' | 'undo_defer' | undefined;
  readonly availableHours?: number | undefined;
  readonly expectedRevision?: number | undefined;
  readonly resumeStep?: 'review_yesterday' | 'plan_today' | 'review_plan' | undefined;
  readonly draft?: Record<string, unknown> | undefined;
  readonly defer?: CanonicalPlanDayDeferInput | undefined;
}

interface CanonicalDeps {
  readonly hubId: string;
  readonly userId: string;
  readonly readDay: (hubId: string, userId: string, date: string) => Promise<unknown[]>;
}

async function loadDayRow(hubId: string, date: string) {
  const [row] = await db
    .select()
    .from(dailyPlanDay)
    .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
    .limit(1);
  return row;
}

async function formatDayResponse(
  deps: CanonicalDeps,
  date: string,
  row: typeof dailyPlanDay.$inferSelect | undefined,
  extra: Record<string, unknown>,
) {
  const [day, items, planning] = await Promise.all([
    buildDayRead(deps.userId, deps.hubId, date, row),
    deps.readDay(deps.hubId, deps.userId, date),
    planningPatterns(deps.userId, deps.hubId),
  ]);
  return jsonResult({ date, day, items, autoPlanned: 0, unplaced: [], ...extra, planning });
}

function normalizeDeferReason(
  reason: DeferralReason | string | undefined,
): DeferralReason | undefined {
  if (reason === undefined) return undefined;
  return typeof reason === 'string' ? { kind: 'other', note: reason } : reason;
}

async function runPropose(deps: CanonicalDeps, input: CanonicalPlanDayInput) {
  const draft = input.draft ? DailyPlanSnapshot.parse(input.draft) : undefined;
  if (draft && draft.date !== input.date) {
    throw new ValidationError([
      { path: ['draft', 'date'], message: 'Draft date must match the requested day' },
    ]);
  }
  const row = await loadDayRow(deps.hubId, input.date);
  const proposal = await buildDailyProposal({
    userId: deps.userId,
    hubId: deps.hubId,
    date: input.date,
    row,
    draft,
    expectedRevision: input.expectedRevision,
    ...(input.availableHours !== undefined
      ? { maxPlannedMinutes: Math.round(input.availableHours * 60) }
      : {}),
  });
  return formatDayResponse(deps, input.date, row, {
    applied: 0,
    autoPlanned: proposal.draft.sessions.length,
    unplaced: proposal.unplaced,
    availableMinutes: proposal.availableMinutes,
    bufferMinutes: proposal.bufferMinutes,
    proposal,
  });
}

async function runDefer(deps: CanonicalDeps, input: CanonicalPlanDayInput) {
  const organizationId = input.defer?.organizationId ?? input.orgId;
  if (!input.defer?.taskId || !organizationId) {
    throw new ValidationError([
      { path: ['defer'], message: 'defer.taskId and organizationId are required.' },
    ]);
  }
  const deferral = await deferDayTask({
    userId: deps.userId,
    hubId: deps.hubId,
    date: input.date,
    taskId: input.defer.taskId,
    organizationId,
    targetDate: input.defer.targetDate,
    reason: normalizeDeferReason(input.defer.reason),
  });
  return formatDayResponse(deps, input.date, await loadDayRow(deps.hubId, input.date), {
    applied: 1,
    deferral,
  });
}

async function runSaveDraft(deps: CanonicalDeps, input: CanonicalPlanDayInput) {
  if (!input.draft) {
    throw new ValidationError([{ path: ['draft'], message: 'draft is required.' }]);
  }
  const saved = await saveDailyDayDraft({
    hubId: deps.hubId,
    userId: deps.userId,
    date: input.date,
    draft: DailyPlanSnapshot.parse(input.draft),
    resumeStep: input.resumeStep ?? 'plan_today',
    expectedRevision: input.expectedRevision,
  });
  return formatDayResponse(deps, input.date, saved, { applied: 1 });
}

async function runUndoDefer(deps: CanonicalDeps, input: CanonicalPlanDayInput) {
  if (!input.defer?.taskId) {
    throw new ValidationError([
      { path: ['defer', 'taskId'], message: 'defer.taskId is required.' },
    ]);
  }
  await undoDayDeferral({
    userId: deps.userId,
    hubId: deps.hubId,
    date: input.date,
    taskId: input.defer.taskId,
  });
  return formatDayResponse(deps, input.date, await loadDayRow(deps.hubId, input.date), {
    applied: 1,
  });
}

/** Dispatch canonical Hub-scoped `plan_day` modes. */
export async function runCanonicalPlanDay(
  ctx: McpContext,
  input: CanonicalPlanDayInput,
  callerHub: (context: McpContext) => Promise<{ hubId: string; userId: string }>,
  readDay: CanonicalDeps['readDay'],
) {
  const mode = input.mode;
  const writes =
    mode === 'save_draft' || mode === 'confirm' || mode === 'defer' || mode === 'undo_defer';
  requireScope(ctx.scopes, writes ? 'work:write' : 'work:read');
  const { hubId, userId } = await callerHub(ctx);
  const deps: CanonicalDeps = { hubId, userId, readDay };
  if (mode === 'propose') return runPropose(deps, input);
  if (mode === 'save_draft') return runSaveDraft(deps, input);
  if (mode === 'confirm') {
    const confirmed = await confirmDailyPlanDraft({
      hubId,
      userId,
      date: input.date,
      expectedRevision: input.expectedRevision,
    });
    return formatDayResponse(deps, input.date, confirmed, { applied: 1 });
  }
  if (mode === 'defer') return runDefer(deps, input);
  if (mode === 'undo_defer') return runUndoDefer(deps, input);
  return formatDayResponse(deps, input.date, await loadDayRow(hubId, input.date), { applied: 0 });
}
