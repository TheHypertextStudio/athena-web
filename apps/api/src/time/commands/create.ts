/**
 * `time/commands/create` — live timer starts and historical/reconstructed record creation for
 * `time/commands`.
 *
 * Depends on {@link ./shared} and {@link ./segments}, plus `time/access`, `time/anchor-suggestion`,
 * and `time/task-anchor` for hub ownership, schedule linkage, and task anchoring.
 */
import { db, timeAllocation, timeContext, timeInterval, timeRecord } from '@docket/db';

import { ValidationError } from '../../error';
import { assertOwnedTimeCategory, prepareInitialTimeContexts, resolveTimeHubId } from '../access';
import { resolveAnchorSuggestion } from '../anchor-suggestion';
import { resolveTargetOrganization, resolveTaskAnchor } from '../task-anchor';
import { shouldJoinSegment } from '../timer-join';
import { closeOpenHumanSegments, latestHumanSegment, resumeJoinedSegment } from './segments';
import {
  announceTimer,
  finishAnchorTimerStart,
  prepareAnchorTimerStart,
  toTimeRecordOut,
  type TaskAnchor,
  type TaskTimerStartState,
  type TimeRecordCreateInput,
  type TimeRecordInput,
  type TimeRecordRow,
  type TimeTx,
} from './shared';

interface PlanningAnchorRef {
  readonly taskId: string;
}

interface PlanningContextRef {
  readonly calendarItemId: string;
}

interface CreateRecordDraft {
  readonly userId: string;
  readonly hubId: string;
  readonly input: TimeRecordCreateInput;
  readonly now: Date;
  readonly live: boolean;
  readonly captureSource: NonNullable<TimeRecordCreateInput['captureSource']>;
  readonly historicalStart: Date | null;
  readonly historicalEnd: Date | null;
  readonly anchor: TaskAnchor;
  readonly contexts: Awaited<ReturnType<typeof prepareInitialTimeContexts>>;
  readonly planningContext: PlanningContextRef | null;
}

interface CreatedRecordOutcome {
  readonly record: TimeRecordRow;
  readonly switchedFrom: string[];
  readonly taskTimerStart: TaskTimerStartState | null;
}

/** Read a Docket task id out of a typed primary context when supplied that way. */
function taskIdFromPrimaryRef(
  primaryRef: TimeRecordCreateInput['context']['primaryRef'],
): string | undefined {
  if (!primaryRef) return undefined;
  if (primaryRef.source !== 'docket' || primaryRef.kind !== 'work_item') return undefined;
  // `externalId` is required on an `EntityRef`, so the second arm is the fallback, not a guard.
  return primaryRef.docketEntityId ?? primaryRef.externalId;
}

/**
 * Link a starting session back to the calendar block that planned it, when there is one.
 *
 * Resolved on the server from the schedule rather than trusted from the client so plan-vs-actual
 * stays accurate without contributing to rollups.
 */
async function resolvePlanningContext(
  userId: string,
  hubId: string,
  anchor: PlanningAnchorRef,
  now: Date,
): Promise<PlanningContextRef | null> {
  const suggestion = await resolveAnchorSuggestion(userId, hubId, now);
  if (suggestion?.taskId !== anchor.taskId) return null;
  if (!suggestion.calendarItemId) return null;
  return { calendarItemId: suggestion.calendarItemId };
}

function resolveIntervalSource(
  live: boolean,
  captureSource: CreateRecordDraft['captureSource'],
): 'user_timer' | 'reconstructed_entry' | 'manual_entry' {
  if (live) return 'user_timer';
  return captureSource === 'reconstructed' ? 'reconstructed_entry' : 'manual_entry';
}

interface HistoricalBounds {
  readonly historicalStart: Date | null;
  readonly historicalEnd: Date | null;
}

function resolveHistoricalBounds(input: TimeRecordCreateInput, live: boolean): HistoricalBounds {
  const historicalStart = input.startsAt ? new Date(input.startsAt) : null;
  const historicalEnd = input.endsAt ? new Date(input.endsAt) : null;
  if (!live && (!historicalStart || !historicalEnd)) {
    throw new Error('Validated historical time was missing its bounds');
  }
  return { historicalStart, historicalEnd };
}

async function prepareCreateDraft(
  userId: string,
  hubId: string,
  input: TimeRecordCreateInput,
  now: Date,
): Promise<CreateRecordDraft> {
  await assertOwnedTimeCategory(input.context.suggestedCategoryId, hubId);
  const live = input.startNow !== false;
  const captureSource = input.captureSource ?? (live ? 'live' : 'manual');
  const { historicalStart, historicalEnd } = resolveHistoricalBounds(input, live);
  const anchor = await resolveTaskAnchor(userId, {
    taskId: input.context.taskId ?? taskIdFromPrimaryRef(input.context.primaryRef),
    organizationId: input.context.organizationId,
    label: input.context.label,
  });
  if (!anchor && !live) {
    throw new ValidationError([
      { message: 'Historical time must name the work it records', path: ['context', 'label'] },
    ]);
  }
  const contexts = await prepareInitialTimeContexts(userId, input.context);
  const planningContext =
    live && anchor ? await resolvePlanningContext(userId, hubId, anchor, now) : null;
  return {
    userId,
    hubId,
    input,
    now,
    live,
    captureSource,
    historicalStart,
    historicalEnd,
    anchor,
    contexts,
    planningContext,
  };
}

async function insertRecordContexts(
  tx: TimeTx,
  recordId: string,
  draft: CreateRecordDraft,
): Promise<void> {
  if (draft.contexts.length > 0) {
    await tx.insert(timeContext).values(
      draft.contexts.map((context) => ({
        timeRecordId: recordId,
        role: context.role,
        entityKind: context.entityRef.kind,
        sourceSystem: context.entityRef.source,
        externalId: context.entityRef.externalId,
        titleSnapshot: context.entityRef.title,
        urlSnapshot: context.entityRef.url,
        docketEntityId: context.entityRef.docketEntityId,
        organizationId: context.organizationId,
        createdByUserId: draft.userId,
      })),
    );
  }
  if (draft.planningContext) {
    await tx.insert(timeContext).values({
      timeRecordId: recordId,
      role: 'planning_context',
      entityKind: 'calendar_event',
      sourceSystem: 'docket',
      externalId: draft.planningContext.calendarItemId,
      docketEntityId: draft.planningContext.calendarItemId,
      organizationId: draft.anchor?.organizationId ?? null,
      createdByUserId: draft.userId,
    });
  }
}

function buildTimeRecordInsertValues(draft: CreateRecordDraft): typeof timeRecord.$inferInsert {
  const { anchor, captureSource, historicalEnd, historicalStart, hubId, input, live, now, userId } =
    draft;
  return {
    hubId,
    createdByUserId: userId,
    taskId: anchor?.taskId ?? null,
    // The person's own words win over the task's title: `time_record.title` is what they said
    // at the moment they tracked, so renaming the task later must not rewrite that history.
    title: input.context.label?.trim() ?? anchor?.title ?? '',
    status: live ? 'open' : 'closed',
    categoryId: input.context.suggestedCategoryId ?? null,
    captureSource,
    ...(live
      ? { startedAt: now }
      : { startedAt: historicalStart, endedAt: historicalEnd, closedAt: now }),
  };
}

function buildInitialIntervalValues(
  recordId: string,
  draft: CreateRecordDraft,
): typeof timeInterval.$inferInsert {
  const { anchor, captureSource, historicalEnd, historicalStart, hubId, live, now, userId } = draft;
  return {
    timeRecordId: recordId,
    hubId,
    taskId: anchor?.taskId ?? null,
    actorKind: 'human',
    userId,
    mode: 'human_active',
    source: resolveIntervalSource(live, captureSource),
    // The guard in `resolveHistoricalBounds` already proved both bounds are non-null when `live`
    // is false, so these fallbacks are unreachable.
    /* v8 ignore next 2 -- @preserve defensive: historical bounds are already validated non-null */
    startedAt: live ? now : (historicalStart ?? now),
    ...(live ? {} : { endedAt: historicalEnd ?? now, closedAt: now }),
  };
}

async function insertCreatedRecordTx(
  tx: TimeTx,
  draft: CreateRecordDraft,
): Promise<CreatedRecordOutcome> {
  const { anchor, hubId, live, now, userId } = draft;
  const taskTimerStart = live ? await prepareAnchorTimerStart(tx, anchor) : null;
  const switchedFrom = live ? await closeOpenHumanSegments(tx, hubId, userId, now) : [];
  const [inserted] = await tx
    .insert(timeRecord)
    .values(buildTimeRecordInsertValues(draft))
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!inserted) throw new Error('time record insert returned no row');
  await insertRecordContexts(tx, inserted.id, draft);
  // The anchor IS the subject, so it is also the reportable credit. An unanchored session gains its
  // allocation when it is named, which is also when it first becomes reportable.
  if (anchor) {
    await tx.insert(timeAllocation).values({
      timeRecordId: inserted.id,
      targetKind: 'task',
      targetId: anchor.taskId,
      organizationId: anchor.organizationId,
      basisPoints: 10_000,
    });
  }
  await tx.insert(timeInterval).values(buildInitialIntervalValues(inserted.id, draft));
  return { record: inserted, switchedFrom, taskTimerStart };
}

async function announceCreatedTimer(
  draft: CreateRecordDraft,
  hydrated: TimeRecordInput,
  switchedFrom: string[],
): Promise<void> {
  const previous = switchedFrom[0] ?? null;
  // An unanchored session has no task to read a workspace from, so the event is attributed to
  // the workspace its task will land in once it is named. Athena must see the start either way.
  const organizationId =
    draft.anchor?.organizationId ??
    (await resolveTargetOrganization(db, draft.userId, draft.input.context.organizationId));
  await announceTimer(previous ? 'timer_switched' : 'timer_started', hydrated, {
    userId: draft.userId,
    organizationId,
    actorId: draft.anchor?.actorId ?? null,
    occurredAt: draft.now,
    previousTimeRecordId: previous,
  });
}

/**
 * Create a live timer or a closed historical/reconstructed record.
 *
 * Live creation anchors to a task when possible, applies the sub-minute continuation rule to reopen
 * an immediately preceding segment on the same task, and atomically switches away from any active
 * human timer in the caller's Hub.
 *
 * @param userId - The tracking user.
 * @param input - The typed create body.
 * @returns The hydrated live or historical time record.
 */
export async function createTimeRecord(
  userId: string,
  input: TimeRecordCreateInput,
): Promise<TimeRecordInput> {
  const hubId = await resolveTimeHubId(userId);
  const now = new Date();
  const draft = await prepareCreateDraft(userId, hubId, input, now);
  if (draft.live) {
    const candidate = await latestHumanSegment(hubId, userId);
    if (candidate && shouldJoinSegment(candidate, draft.anchor?.taskId ?? null, now)) {
      const joined = await resumeJoinedSegment({
        userId,
        hubId,
        candidate,
        now,
        anchor: draft.anchor,
      });
      if (joined) return joined;
    }
  }
  const outcome = await db.transaction((tx) => insertCreatedRecordTx(tx, draft));
  if (draft.live) {
    await finishAnchorTimerStart(draft.anchor, outcome.taskTimerStart);
  }
  const hydrated = await toTimeRecordOut(outcome.record, userId, now);
  if (draft.live) {
    await announceCreatedTimer(draft, hydrated, outcome.switchedFrom);
  }
  return hydrated;
}
