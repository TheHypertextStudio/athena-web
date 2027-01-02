/**
 * `@docket/api` — the weekly planner.
 *
 * @remarks
 * One pure function, {@link planWeek}, turns a person's standing commitments and declared
 * availability into a placed week. It is deliberately deterministic and has no I/O, no clock of
 * its own and no model call: the same inputs always produce the same week, which is what makes
 * "does the scheduler ever put work in protected time?" a question a test can answer across a
 * hundred generated weeks instead of a question of trust.
 *
 * **The passes, in order, and why that order.**
 *
 * 1. *Anchored commitments first* — filming sessions and community meetings are the least
 *    movable things in the week (a location, a crew, other people's calendars), and they are the
 *    longest. First-fit-decreasing over them wastes the least field time.
 * 2. *Contiguous desk work* — writing and architecture, longest first, never split.
 * 3. *Reflection* — every meeting-shaped commitment in the week, whether the planner placed it
 *    or it was already on the calendar, gets a debrief placed after it on the same day and
 *    linked back to it. This is derived, never asked for: it is the single largest source of
 *    "and a debrief after each of those" input the person would otherwise have to supply.
 * 4. *Interstitial reading* — only into travel/waiting gaps. If there is no travel that week
 *    there is no reading, and the run says so rather than putting a paperback at a desk.
 * 5. *Backfill* — the remaining holes, largest first, absorbed by whichever shapes the person
 *    allowed to absorb slack, until no hole exceeds the configured threshold.
 *
 * Protected time never enters the pool at all (see `availability.ts`), so no pass can reach it.
 */
import type {
  AvailabilityWindow,
  AvailabilityWindowKind,
  SchedulingCommitment,
  UnplacedDemandOut,
  WorkShape,
} from '@docket/planning/scheduling-contract';
import { WORK_SHAPES, workShapeProfile } from '@docket/planning/scheduling-contract';

import type { BusyItem } from './availability';
import { detectTransitGaps, expandAvailability } from './availability';
import type { ActualsIndex, DurationSource } from './duration-model';
import { estimateSessionMinutes } from './duration-model';
import type { Span } from '@docket/planning/intervals';
import { SpanPool, spanMinutes, subtractIntervals } from '@docket/planning/intervals';
import { localDateString } from '@docket/planning/zoned-time';

import { acceptableKinds, backfill, subtractDeclared } from './week-planner-gaps';

/** One block the planner decided to place. */
export interface PlannedBlock {
  /** Stable within a run; becomes the block's identity before it has a database id. */
  readonly key: string;
  readonly shape: WorkShape;
  readonly title: string;
  readonly date: string;
  readonly start: number;
  readonly end: number;
  readonly organizationId: string | null;
  readonly location: string | null;
  readonly workPlaceId: string | null;
  readonly attendees: readonly string[];
  readonly commitmentId: string | null;
  /** The planned block this one is anchored to, when both come from this run. */
  readonly anchorKey: string | null;
  /** The already-existing calendar item this one is anchored to, when it predates the run. */
  readonly anchorCalendarItemId: string | null;
  readonly durationSource: DurationSource;
}

/** Everything {@link planWeek} needs, and nothing it does not. */
export interface PlanWeekInput {
  readonly weekStartDate: string;
  readonly timezone: string;
  readonly windows: readonly AvailabilityWindow[];
  readonly commitments: readonly SchedulingCommitment[];
  readonly busy: readonly BusyItem[];
  readonly actuals: ActualsIndex;
  readonly reflectionForMeetings: boolean;
  readonly backfillShapes: readonly WorkShape[];
  readonly maxUnplannedGapMinutes: number;
  readonly minTransitGapMinutes: number;
  readonly maxTransitGapMinutes: number;
}

/** A remaining hole in the week, reported honestly rather than hidden. */
export interface PlannedGap {
  readonly date: string;
  readonly kind: AvailabilityWindowKind;
  readonly start: number;
  readonly end: number;
  readonly minutes: number;
}

/** The planner's complete answer. */
export interface PlanWeekResult {
  readonly blocks: readonly PlannedBlock[];
  readonly unplaced: readonly UnplacedDemandOut[];
  readonly availableMinutes: number;
  readonly scheduledMinutes: number;
  readonly protectedMinutes: number;
  readonly gaps: readonly PlannedGap[];
  readonly largestGapMinutes: number;
}

/**
 * Plan one week.
 *
 * @param input - Availability, commitments, existing commitments, and measured durations.
 * @returns the placed blocks, everything that could not be placed and why, and the coverage
 *   numbers computed from what actually remained free.
 */
export function planWeek(input: PlanWeekInput): PlanWeekResult {
  const { pool, totalAvailableMinutes, protectedMinutes } = buildAvailabilityPool(input);
  const { placeable, unplaced } = partitionPlaceableCommitments(input.commitments);
  const demands = expandDemands(placeable, input.actuals);
  const blocks: PlannedBlock[] = [];
  const placedCountByCommitment = new Map<string, number>();
  const reflectionMinutes = input.reflectionForMeetings
    ? workShapeProfile('reflection_debrief').defaultMinutes
    : 0;
  const placeDebrief = createDebriefPlacer(pool, blocks, reflectionMinutes);

  placeContiguousDemands(
    { pool, blocks, unplaced, placedCountByCommitment },
    demands,
    reflectionMinutes,
    placeDebrief,
  );
  if (input.reflectionForMeetings) placeExistingMeetingDebriefs(input, placeDebrief, unplaced);
  placeInterstitialDemands(pool, blocks, placedCountByCommitment, demands);
  backfill(pool, blocks, input.backfillShapes, input.maxUnplannedGapMinutes);
  recordUnplacedCommitments(placeable, placedCountByCommitment, unplaced);

  const { gaps, remainingMinutes, largestGapMinutes } = summarizeGaps(
    pool,
    input.maxUnplannedGapMinutes,
  );
  return {
    blocks: blocks.sort((a, b) => a.start - b.start),
    unplaced,
    availableMinutes: totalAvailableMinutes,
    scheduledMinutes: Math.max(0, totalAvailableMinutes - remainingMinutes),
    protectedMinutes,
    gaps,
    largestGapMinutes,
  };
}

/** The distinct shapes present in a set of blocks, in taxonomy order. */
export function shapesPresent(blocks: readonly PlannedBlock[]): WorkShape[] {
  const present = new Set(blocks.map((b) => b.shape));
  return WORK_SHAPES.filter((s) => present.has(s));
}

/** A single session to place, expanded from a commitment. */
interface Demand {
  readonly commitment: SchedulingCommitment;
  readonly index: number;
  readonly minutes: number;
  readonly durationSource: DurationSource;
}

interface DebriefAnchor {
  readonly key: string | null;
  readonly calendarItemId: string | null;
  readonly title: string;
  readonly end: number;
  readonly date: string;
  readonly organizationId: string | null;
}

interface PlacementState {
  readonly pool: SpanPool;
  readonly blocks: PlannedBlock[];
  readonly unplaced: UnplacedDemandOut[];
  readonly placedCountByCommitment: Map<string, number>;
}

/** Blocks whose presence in the week earns a debrief afterwards. */
const MEETING_SHAPES: ReadonlySet<WorkShape> = new Set<WorkShape>([
  'filming_session',
  'community_meeting',
]);

function buildAvailabilityPool(input: PlanWeekInput) {
  const busyIntervals = input.busy.map((b) => ({ start: b.start, end: b.end }));
  const availability = expandAvailability({
    weekStartDate: input.weekStartDate,
    timezone: input.timezone,
    windows: input.windows,
    busy: busyIntervals,
  });
  // Travel windows are discovered from the day's own located commitments, then held to the same
  // protection rules as any declared window.
  const inferredTransit = detectTransitGaps({
    busy: input.busy,
    timezone: input.timezone,
    minMinutes: input.minTransitGapMinutes,
    maxMinutes: input.maxTransitGapMinutes,
  });
  // Protection outranks discovery: a gap overlapping protected or booked time is not free.
  const transit = subtractDeclared(inferredTransit, [
    ...availability.protectedIntervals,
    ...busyIntervals,
  ]);
  // Discovery reclassifies rather than adds, so shared desk minutes become transit instead of
  // appearing in both pools.
  const nonTransitFree = subtractIntervals(
    availability.free,
    transit.map((s) => ({ start: s.start, end: s.end })),
  );
  const pool = new SpanPool([...nonTransitFree, ...transit]);
  // Minutes already booked inside declared windows count as scheduled time, not missing time.
  const busyInsideWindows = Math.max(
    0,
    availability.availableMinutes - availability.free.reduce((sum, s) => sum + spanMinutes(s), 0),
  );
  return {
    pool,
    totalAvailableMinutes: pool.remainingMinutes() + busyInsideWindows,
    protectedMinutes: availability.protectedMinutes,
  };
}

function partitionPlaceableCommitments(commitments: readonly SchedulingCommitment[]) {
  const active = commitments.filter((c) => c.active && c.sessionsPerWeek > 0);
  const placeable: SchedulingCommitment[] = [];
  const unplaced: UnplacedDemandOut[] = [];
  // Requirement failures are reported before any placement runs, so a missing location is never
  // reported as "the week was full".
  for (const commitment of active) {
    const unmet = unmetRequirement(commitment);
    if (unmet !== null) {
      unplaced.push({
        commitmentId: commitment.id,
        shape: commitment.shape,
        title: commitment.title,
        requestedSessions: commitment.sessionsPerWeek,
        placedSessions: 0,
        reason: unmet,
      });
      continue;
    }
    placeable.push(commitment);
  }
  return { placeable, unplaced };
}

function expandDemands(
  placeable: readonly SchedulingCommitment[],
  actuals: ActualsIndex,
): Demand[] {
  const demands: Demand[] = [];
  for (const commitment of placeable) {
    const estimate = estimateSessionMinutes({
      shape: commitment.shape,
      taskId: commitment.taskId,
      requestedMinutes: commitment.minutesPerSession,
      actuals,
    });
    for (let i = 0; i < commitment.sessionsPerWeek; i += 1) {
      demands.push({
        commitment,
        index: i,
        minutes: estimate.minutes,
        durationSource: estimate.source,
      });
    }
  }
  return demands;
}

function createDebriefPlacer(
  pool: SpanPool,
  blocks: PlannedBlock[],
  reflectionMinutes: number,
): (anchor: DebriefAnchor) => PlannedBlock | null {
  return (anchor) => {
    for (const kind of acceptableKinds('reflection_debrief')) {
      const span = pool.take(reflectionMinutes, {
        kind,
        notBefore: anchor.end,
        date: anchor.date,
      });
      if (span === null) continue;
      const block: PlannedBlock = {
        key: `plan-${String(blocks.length)}`,
        shape: 'reflection_debrief',
        title: `Debrief: ${anchor.title}`,
        date: span.date,
        start: span.start,
        end: span.end,
        organizationId: anchor.organizationId,
        location: null,
        workPlaceId: null,
        attendees: [],
        commitmentId: null,
        anchorKey: anchor.key,
        anchorCalendarItemId: anchor.calendarItemId,
        durationSource: 'shape_default',
      };
      blocks.push(block);
      return block;
    }
    return null;
  };
}

function placeContiguousDemands(
  state: PlacementState,
  demands: readonly Demand[],
  reflectionMinutes: number,
  placeDebrief: (anchor: DebriefAnchor) => PlannedBlock | null,
): void {
  // First-fit-decreasing: the longest, least-movable sessions claim their windows first.
  // Interstitial shapes are held back to their own pass; they only ever consume travel time,
  // which nothing else competes for.
  const scheduledDemands = demands
    .filter((d) => workShapeProfile(d.commitment.shape).placement === 'contiguous')
    .sort((a, b) => b.minutes - a.minutes);
  const placedDatesByCommitment = new Map<string, Set<string>>();

  for (const demand of scheduledDemands) {
    const used = placedDatesByCommitment.get(demand.commitment.id) ?? new Set<string>();
    const needsDebrief = reflectionMinutes > 0 && MEETING_SHAPES.has(demand.commitment.shape);
    const span = takeContiguousSpan(state.pool, demand, used, needsDebrief ? reflectionMinutes : 0);
    if (span === null) continue;
    used.add(span.date);
    placedDatesByCommitment.set(demand.commitment.id, used);
    state.placedCountByCommitment.set(
      demand.commitment.id,
      (state.placedCountByCommitment.get(demand.commitment.id) ?? 0) + 1,
    );
    const block = toBlock(demand, span, state.blocks.length);
    state.blocks.push(block);
    if (!needsDebrief) continue;
    const debrief = placeDebrief({
      key: block.key,
      calendarItemId: null,
      title: block.title,
      end: block.end,
      date: block.date,
      organizationId: block.organizationId,
    });
    if (debrief === null) state.unplaced.push(unplacedDebrief(block.title));
  }
}

function takeContiguousSpan(
  pool: SpanPool,
  demand: Demand,
  usedDates: ReadonlySet<string>,
  trailingDebriefMinutes: number,
): Span | null {
  const profile = workShapeProfile(demand.commitment.shape);
  // A meeting-shaped block that leaves no room to debrief has not really been scheduled, so the
  // first attempts insist the debrief fits too; only if the week is genuinely that tight does the
  // block land somewhere it cannot be followed.
  const attempts =
    trailingDebriefMinutes > 0
      ? [
          { trailing: trailingDebriefMinutes, spread: true },
          { trailing: trailingDebriefMinutes, spread: false },
          { trailing: 0, spread: true },
          { trailing: 0, spread: false },
        ]
      : [
          { trailing: 0, spread: true },
          { trailing: 0, spread: false },
        ];

  for (const attempt of attempts) {
    for (const kind of acceptableKinds(demand.commitment.shape)) {
      const span = pool.take(demand.minutes, {
        kind,
        reserveAfterMinutes: profile.bufferAfterMinutes,
        ...(attempt.trailing > 0 ? { requireTrailingMinutes: attempt.trailing } : {}),
        ...(attempt.spread ? { excludeDates: usedDates } : {}),
      });
      if (span !== null) return span;
    }
  }
  return null;
}

function placeExistingMeetingDebriefs(
  input: PlanWeekInput,
  placeDebrief: (anchor: DebriefAnchor) => PlannedBlock | null,
  unplaced: UnplacedDemandOut[],
): void {
  // Pre-existing calendar events with attendees earn a debrief too — the week is debriefed as it
  // actually is, not only as the planner built it.
  const existingAnchors = input.busy
    .filter((item) => item.attendees.length > 0)
    .map((item) => ({
      key: null,
      calendarItemId: item.id,
      title: item.title,
      end: item.end,
      date: localDateString(new Date(item.start), input.timezone),
      organizationId: null,
    }))
    .sort((a, b) => a.end - b.end);
  for (const anchor of existingAnchors) {
    if (placeDebrief(anchor) === null) unplaced.push(unplacedDebrief(anchor.title));
  }
}

function placeInterstitialDemands(
  pool: SpanPool,
  blocks: PlannedBlock[],
  placedCountByCommitment: Map<string, number>,
  demands: readonly Demand[],
): void {
  const interstitialDemands = demands.filter(
    (d) => workShapeProfile(d.commitment.shape).placement === 'interstitial',
  );
  for (const demand of interstitialDemands) {
    const profile = workShapeProfile(demand.commitment.shape);
    // Longest-first, not earliest-first: the value of interstitial time scales with how long the
    // stretch is. Taking the longest remaining stretch each time also spreads reading across
    // distinct rides rather than stacking it into one morning commute.
    const span =
      pool.takeLongest(demand.minutes, Math.min(demand.minutes, profile.minMinutes), {
        kind: profile.windowKind,
      }) ?? pool.take(profile.minMinutes, { kind: profile.windowKind });
    if (span === null) continue;
    placedCountByCommitment.set(
      demand.commitment.id,
      (placedCountByCommitment.get(demand.commitment.id) ?? 0) + 1,
    );
    blocks.push(toBlock(demand, span, blocks.length));
  }
}

function recordUnplacedCommitments(
  placeable: readonly SchedulingCommitment[],
  placedCountByCommitment: ReadonlyMap<string, number>,
  unplaced: UnplacedDemandOut[],
): void {
  for (const commitment of placeable) {
    const placed = placedCountByCommitment.get(commitment.id) ?? 0;
    if (placed >= commitment.sessionsPerWeek) continue;
    const reason =
      workShapeProfile(commitment.shape).placement === 'interstitial'
        ? 'no_matching_window'
        : 'week_full';
    unplaced.push({
      commitmentId: commitment.id,
      shape: commitment.shape,
      title: commitment.title,
      requestedSessions: commitment.sessionsPerWeek,
      placedSessions: placed,
      reason,
    });
  }
}

function summarizeGaps(pool: SpanPool, maxUnplannedGapMinutes: number) {
  const remaining = pool.spans;
  const remainingMinutes = remaining.reduce((sum, s) => sum + spanMinutes(s), 0);
  const largestGapMinutes = remaining.reduce((max, s) => Math.max(max, spanMinutes(s)), 0);
  const gaps: PlannedGap[] = remaining
    .filter((s) => spanMinutes(s) > maxUnplannedGapMinutes)
    .map((s) => ({
      date: s.date,
      kind: s.kind,
      start: s.start,
      end: s.end,
      minutes: spanMinutes(s),
    }));
  return { gaps, remainingMinutes, largestGapMinutes };
}

function unplacedDebrief(title: string): UnplacedDemandOut {
  return {
    commitmentId: null,
    shape: 'reflection_debrief',
    title: `Debrief: ${title}`,
    requestedSessions: 1,
    placedSessions: 0,
    reason: 'no_matching_window',
  };
}

/**
 * Check a commitment can produce a well-formed block of its shape.
 *
 * @returns the reason it cannot, or null when it can.
 */
function unmetRequirement(commitment: SchedulingCommitment): UnplacedDemandOut['reason'] | null {
  const profile = workShapeProfile(commitment.shape);
  for (const requirement of profile.requires) {
    if (
      requirement === 'location' &&
      commitment.workPlaceId === null &&
      (commitment.location ?? '').trim() === ''
    ) {
      return 'missing_location';
    }
    if (requirement === 'attendees' && commitment.attendees.length === 0) {
      return 'missing_attendees';
    }
  }
  return null;
}

/** Turn one satisfied demand into a block. */
function toBlock(demand: Demand, span: Span, ordinal: number): PlannedBlock {
  return {
    key: `plan-${String(ordinal)}`,
    shape: demand.commitment.shape,
    title: demand.commitment.title,
    date: span.date,
    start: span.start,
    end: span.end,
    organizationId: demand.commitment.organizationId,
    location: demand.commitment.location,
    workPlaceId: demand.commitment.workPlaceId,
    attendees: demand.commitment.attendees,
    commitmentId: demand.commitment.id,
    anchorKey: null,
    anchorCalendarItemId: null,
    durationSource: demand.durationSource,
  };
}
