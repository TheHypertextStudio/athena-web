/**
 * `@docket/api` — `weekly_plan`: Hub-scoped weekly focus, scheduling preferences, and auto-schedule.
 *
 * @remarks
 * Action-discriminated to keep the local-model toolbox compact. Registered at `work:read`; every
 * mutating action enforces `work:write` inside the handler. All writes reuse the canonical
 * REST services (`services/weekly-focus.ts`, `services/scheduling/repository`, `week-service.ts`).
 */
import { db, genId } from '@docket/db';
import {
  SchedulingPreferencesUpdate,
  WORK_SHAPES,
  WORK_SHAPE_PROFILES,
  type SchedulingCommitment,
  type WeekPlanOut,
} from '@docket/planning/scheduling-contract';
import {
  AcceptWeeklyFocusInput,
  CheckInWeeklyObjectiveInput,
  SaveWeeklyFocusInput,
} from '@docket/planning/weekly-focus-contract';
import { localDateString, weekStartOf } from '@docket/planning/zoned-time';
import { z } from 'zod';

import { ValidationError } from '../error';
import { EMPTY_ACTUALS } from '../services/scheduling/duration-model';
import {
  latestRunForWeek,
  loadBusyItems,
  loadOrganizationNames,
  loadSchedulingPreferences,
  loadWeekBlocks,
  saveSchedulingPreferences,
  weekBounds,
} from '../services/scheduling/repository';
import { planWeek } from '../services/scheduling/week-planner';
import { generateWeek, toWeekPlan } from '../services/scheduling/week-service';
import {
  acceptWeeklyFocus,
  checkInWeeklyObjective,
  readWeeklyFocus,
  saveWeeklyFocusDraft,
} from '../services/weekly-focus';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { callerHub } from './plan-tools';
import { jsonResult, runTool } from './result';
import { requireScope } from './scope';

const WeeklyAction = z.enum([
  'focus_read',
  'focus_save_draft',
  'focus_accept',
  'focus_check_in',
  'preferences_read',
  'preferences_update',
  'schedule_read',
  'schedule_generate',
]);

function requireField<T>(value: T | undefined, path: string, message: string): T {
  if (value === undefined) throw new ValidationError([{ path: [path], message }]);
  return value;
}

function serializePreferences(preferences: Awaited<ReturnType<typeof loadSchedulingPreferences>>) {
  return {
    hubId: preferences.hubId,
    timezone: preferences.timezone,
    windows: preferences.windows.map((w) => ({ ...w })),
    commitments: preferences.commitments.map(
      (commitment): z.input<typeof SchedulingCommitment> => ({
        ...commitment,
        attendees: [...commitment.attendees],
      }),
    ),
    reflectionForMeetings: preferences.reflectionForMeetings,
    backfillShapes: [...preferences.backfillShapes],
    checkInCadenceMinutes: preferences.checkInCadenceMinutes,
    autoReorganizeOnDrift: preferences.autoReorganizeOnDrift,
    maxUnplannedGapMinutes: preferences.maxUnplannedGapMinutes,
    minTransitGapMinutes: preferences.minTransitGapMinutes,
    maxTransitGapMinutes: preferences.maxTransitGapMinutes,
    configured: preferences.configured,
  };
}

async function readScheduleWeek(userId: string, hubId: string, weekStartDate?: string) {
  const preferences = await loadSchedulingPreferences(db, hubId);
  const now = new Date();
  const week = weekStartOf(weekStartDate ?? localDateString(now, preferences.timezone));
  const bounds = weekBounds(week, preferences.timezone);
  const busy = await loadBusyItems(db, userId, bounds);
  const replay = planWeek({
    weekStartDate: week,
    timezone: preferences.timezone,
    windows: preferences.windows,
    commitments: [],
    busy,
    actuals: EMPTY_ACTUALS,
    reflectionForMeetings: false,
    backfillShapes: [],
    maxUnplannedGapMinutes: preferences.maxUnplannedGapMinutes,
    minTransitGapMinutes: preferences.minTransitGapMinutes,
    maxTransitGapMinutes: preferences.maxTransitGapMinutes,
  });
  const run = await latestRunForWeek(db, hubId, week);
  const weekBlocks = await loadWeekBlocks(db, userId, bounds, preferences.timezone);
  const orgNames = await loadOrganizationNames(
    db,
    weekBlocks.flatMap((b) => (b.organizationId === null ? [] : [b.organizationId])),
  );
  const blocks: z.input<typeof WeekPlanOut>['blocks'] = weekBlocks.map((b) => ({
    calendarItemId: b.calendarItemId,
    shape: b.shape,
    shapeLabel: WORK_SHAPE_PROFILES[b.shape].label,
    title: b.title,
    startsAt: new Date(b.start).toISOString(),
    endsAt: new Date(b.end).toISOString(),
    date: b.date,
    minutes: Math.round((b.end - b.start) / 60_000),
    organizationId: b.organizationId,
    organizationName: b.organizationId === null ? null : (orgNames.get(b.organizationId) ?? null),
    location: b.location,
    attendees: [...b.attendees],
    origin: b.origin as z.input<typeof WeekPlanOut>['blocks'][number]['origin'],
    anchorCalendarItemId: b.anchorCalendarItemId,
    commitmentId: null,
    durationSource: 'requested',
  }));
  const plan = toWeekPlan({
    runId: run?.id ?? null,
    weekStartDate: week,
    preferences,
    result: { ...replay, blocks: [] },
    persistedIds: new Map(),
    orgNames,
    generatedAt: run?.generatedAt ?? now,
    dryRun: false,
  });
  const present = new Set(blocks.map((b) => b.shape));
  return {
    ...plan,
    blocks,
    shapesPresent: WORK_SHAPES.filter((s) => present.has(s)),
    unplaced: (run?.unplaced ?? []) as typeof plan.unplaced,
  };
}

const WeeklyInputShape = {
  action: WeeklyAction,
  weekStartDate: z.iso.date().optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  draft: z.record(z.string(), z.unknown()).optional(),
  objectiveId: z.string().min(1).optional(),
  status: z.string().min(1).optional(),
  preferences: z.record(z.string(), z.unknown()).optional(),
  dryRun: z.boolean().optional(),
  replaceExisting: z.boolean().optional(),
};

type WeeklyInput = z.infer<z.ZodObject<typeof WeeklyInputShape>>;

async function handleWeeklyFocus(userId: string, input: WeeklyInput): Promise<unknown> {
  if (input.action === 'focus_read') {
    const week = requireField(input.weekStartDate, 'weekStartDate', 'weekStartDate is required.');
    return readWeeklyFocus(userId, week);
  }
  if (input.action === 'focus_save_draft') {
    return saveWeeklyFocusDraft(
      userId,
      SaveWeeklyFocusInput.parse({
        weekStartDate: input.weekStartDate,
        expectedRevision: input.expectedRevision,
        draft: input.draft,
      }),
    );
  }
  if (input.action === 'focus_accept') {
    return acceptWeeklyFocus(
      userId,
      AcceptWeeklyFocusInput.parse({
        weekStartDate: input.weekStartDate,
        expectedRevision: input.expectedRevision,
      }),
    );
  }
  return checkInWeeklyObjective(
    userId,
    CheckInWeeklyObjectiveInput.parse({
      weekStartDate: input.weekStartDate,
      expectedRevision: input.expectedRevision,
      objectiveId: input.objectiveId,
      status: input.status,
    }),
  );
}

async function handleWeeklyScheduling(
  userId: string,
  hubId: string,
  input: WeeklyInput,
): Promise<unknown> {
  if (input.action === 'preferences_read') {
    return serializePreferences(await loadSchedulingPreferences(db, hubId));
  }
  if (input.action === 'preferences_update') {
    const body = SchedulingPreferencesUpdate.parse(
      requireField(input.preferences, 'preferences', 'preferences is required.'),
    );
    const newIds = Array.from({ length: body.commitments?.length ?? 0 }, () => genId());
    return serializePreferences(await saveSchedulingPreferences(db, hubId, body, newIds));
  }
  if (input.action === 'schedule_read') {
    return readScheduleWeek(userId, hubId, input.weekStartDate);
  }
  return generateWeek(db, {
    hubId,
    userId,
    ...(input.weekStartDate !== undefined ? { weekStartDate: input.weekStartDate } : {}),
    ...(input.dryRun !== undefined ? { dryRun: input.dryRun } : {}),
    ...(input.replaceExisting !== undefined ? { replaceExisting: input.replaceExisting } : {}),
  });
}

function isWeeklyWrite(input: WeeklyInput): boolean {
  if (input.action === 'schedule_generate') return input.dryRun !== true;
  return (
    input.action === 'focus_save_draft' ||
    input.action === 'focus_accept' ||
    input.action === 'focus_check_in' ||
    input.action === 'preferences_update'
  );
}

/** Register `weekly_plan` on `server`. */
export function registerWeeklyPlanTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'weekly_plan',
    {
      title: 'Weekly plan and scheduling',
      description: 'Read or update weekly focus, scheduling preferences, and auto-scheduled weeks.',
      inputSchema: WeeklyInputShape,
      outputSchema: z.record(z.string(), z.unknown()),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        requireScope(ctx.scopes, isWeeklyWrite(input) ? 'work:write' : 'work:read');
        const { hubId, userId } = await callerHub(ctx);
        const result = input.action.startsWith('focus_')
          ? await handleWeeklyFocus(userId, input)
          : await handleWeeklyScheduling(userId, hubId, input);
        return jsonResult(result);
      }),
  );
}
