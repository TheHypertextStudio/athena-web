/** Read-only proposal contract and route handler. */
import { type dailyPlanDay, db } from '@docket/db';
import { DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import { proposeDailyPlan } from '@docket/planning/daily-proposal';
import { addDays, instantAt } from '@docket/planning/zoned-time';
import { z } from 'zod';
import type { AgendaOut } from '@docket/planning/agenda-contract';
import type { Interval } from '@docket/planning/intervals';
import { ConflictError } from '../error';
import { loadProposalAvailability } from '../services/daily-proposal-availability';
import {
  loadProposalWork,
  proposalCandidates,
  type VisibleProposalCandidate,
} from '../services/daily-proposal-candidates';
import { restoreLegacyTimeboxes } from '../services/daily-proposal-legacy';
import { loadSchedulingPreferences } from '../services/scheduling/repository';
import { timed, type StageTimes } from '../lib/stage-timing';
import { buildAgendaPayload } from './calendar-shared';
import { loadRecordedDayWork } from './daily-plan-work';

/** Inputs for initial planning or a rebuild of a supplied editable draft. */
export const proposalInput = z.object({
  draft: DailyPlanSnapshot.optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
});
/** Proposed snapshot, and factual reasons for the tasks it names, without persisted changes. */
export const proposalOut = z.object({
  draft: DailyPlanSnapshot,
  revision: z.number().int().nonnegative(),
  startAt: z.iso.datetime(),
  workScheduleMissing: z.boolean(),
  availableMinutes: z.number().nonnegative(),
  bufferMinutes: z.number().nonnegative(),
  fixedIntervals: z.array(
    z.object({
      id: z.string(),
      title: z.string(),
      startsAt: z.iso.datetime(),
      endsAt: z.iso.datetime(),
      kind: z.enum(['event', 'protected']),
      allDay: z.boolean().optional(),
      blocksTime: z.boolean().optional(),
    }),
  ),
  tasks: z.array(
    z.object({
      taskId: z.string(),
      title: z.string(),
      organizationId: z.string(),
      projectName: z.string().nullable(),
      projectId: z.string().nullable(),
      reason: z.string(),
      durationSource: z.enum(['edited', 'estimate', 'history', 'default']),
    }),
  ),
  unplaced: z.array(
    z.object({
      taskId: z.string(),
      remainingMinutes: z.number().positive(),
      reason: z.enum(['blocked', 'no_availability', 'insufficient_time']),
    }),
  ),
  changes: z.array(
    z.object({
      type: z.enum(['added', 'moved', 'removed']),
      sessionId: z.string(),
      previousStartsAt: z.iso.datetime().nullable(),
      startsAt: z.iso.datetime().nullable(),
      taskIds: z.array(z.string()),
    }),
  ),
});

type RecordedWork = Awaited<ReturnType<typeof loadRecordedDayWork>>;

function recordedTaskMinutes(actual: RecordedWork): Map<string, number> {
  const recorded = new Map<string, number>();
  for (const entry of actual)
    if (entry.taskId)
      recorded.set(entry.taskId, (recorded.get(entry.taskId) ?? 0) + entry.recordedMinutes);
  return recorded;
}

function recordedTaskIntervals(actual: RecordedWork, now: Date): Map<string, Interval[]> {
  const intervals = new Map<string, Interval[]>();
  for (const entry of actual) {
    if (!entry.taskId) continue;
    const bounds = intervals.get(entry.taskId) ?? [];
    bounds.push({
      start: Date.parse(entry.startedAt),
      end: entry.endedAt ? Date.parse(entry.endedAt) : now.getTime(),
    });
    intervals.set(entry.taskId, bounds);
  }
  return intervals;
}

function activeTasks(actual: RecordedWork): Set<string> {
  return new Set(
    actual
      .filter((entry) => entry.endedAt === null)
      .flatMap((entry) => (entry.taskId ? [entry.taskId] : [])),
  );
}

function externalCommitments(
  agenda: z.input<typeof AgendaOut>,
  dayStart: Date,
  dayEnd: Date,
  ignored: readonly string[],
): Interval[] {
  return agenda.entries.flatMap((entry) =>
    entry.kind === 'google_calendar_event' &&
    entry.event.blocksTime !== false &&
    !(entry.event.allDayStartDate && ignored.includes(entry.event.id))
      ? [
          {
            start: entry.event.startsAt ? Date.parse(entry.event.startsAt) : dayStart.getTime(),
            end: entry.event.endsAt ? Date.parse(entry.event.endsAt) : dayEnd.getTime(),
          },
        ]
      : [],
  );
}

function activeCommitments(
  actual: RecordedWork,
  candidates: readonly VisibleProposalCandidate[],
  now: Date,
): Interval[] {
  return actual
    .filter((entry) => entry.endedAt === null)
    .map((entry) => {
      const candidate = candidates.find((value) => value.taskId === entry.taskId);
      const remaining = candidate
        ? candidate.plannedMinutes - (candidate.recordedMinutes ?? 0)
        : 15;
      return {
        start: Date.parse(entry.startedAt),
        end: now.getTime() + Math.max(15, remaining) * 60_000,
      };
    });
}

function recordedCommitments(actual: RecordedWork): Interval[] {
  return actual
    .filter((entry) => entry.endedAt !== null)
    .map((entry) => ({
      start: Date.parse(entry.startedAt),
      end: Date.parse(entry.endedAt ?? entry.startedAt),
    }));
}

function candidateMetadata(
  candidate: VisibleProposalCandidate,
): z.input<typeof proposalOut>['tasks'][number] {
  const { taskId, title, organizationId, projectName, projectId, reason, durationSource } =
    candidate;
  return { taskId, title, organizationId, projectName, projectId, reason, durationSource };
}

/**
 * The facts for the tasks a proposal names. The rest of the backlog was weighed but isn't in the plan, and
 * describing thousands of unused tasks made the reply over a megabyte.
 */
function describedTasks(
  candidates: readonly VisibleProposalCandidate[],
  { draft, unplaced }: Pick<ReturnType<typeof proposeDailyPlan>, 'draft' | 'unplaced'>,
): z.input<typeof proposalOut>['tasks'] {
  const named = new Set([...draft.tasks, ...unplaced].map((entry) => entry.taskId));
  return candidates.filter((candidate) => named.has(candidate.taskId)).map(candidateMetadata);
}

interface BuildProposalInput {
  readonly userId: string;
  readonly hubId: string;
  readonly date: string;
  readonly row: typeof dailyPlanDay.$inferSelect | undefined;
  readonly draft?: DailyPlanSnapshot | undefined;
  readonly expectedRevision?: number | undefined;
  readonly maxPlannedMinutes?: number | undefined;
}

function existingSnapshot(input: BuildProposalInput): DailyPlanSnapshot | null {
  return input.draft ?? input.row?.draft ?? input.row?.accepted?.current.snapshot ?? null;
}

/** A proposal slower than this logs where the time went. */
const SLOW_PROPOSAL_MILLIS = 1_000;

/** Log a slow proposal's stages and size. It holds no ids, titles or dates. */
function reportSlowProposal(started: number, times: StageTimes, tasks: number): void {
  const totalMs = Math.round(performance.now() - started);
  if (totalMs >= SLOW_PROPOSAL_MILLIS)
    console.warn('[daily-plan] slow proposal', { totalMs, tasks, ...times });
}

interface ProposalFactsInput {
  readonly userId: string;
  readonly hubId: string;
  readonly date: string;
  readonly draft: DailyPlanSnapshot | null;
  readonly now: Date;
}

/** Read the day's hours, recorded work, calendar and open work, all at once. */
async function readProposalFacts(input: ProposalFactsInput, times: StageTimes) {
  const { userId, hubId, date } = input;
  const { timezone } = await timed(times, 'preferencesMs', loadSchedulingPreferences(db, hubId));
  const dayStart = instantAt(date, 0, timezone);
  const dayEnd = instantAt(addDays(date, 1), 0, timezone);
  const [availability, actual, agenda, work] = await Promise.all([
    timed(times, 'availabilityMs', loadProposalAvailability({ ...input, timezone })),
    timed(times, 'recordedMs', loadRecordedDayWork(hubId, dayStart, dayEnd)),
    timed(
      times,
      'agendaMs',
      // Only calendar events block time; the planned work is already in the draft.
      buildAgendaPayload(userId, { date, dayStart, dayEnd, includeTaskTimeboxes: false }),
    ),
    timed(times, 'workMs', loadProposalWork({ ...input, dayEnd, times })),
  ]);
  return { dayStart, dayEnd, availability, actual, agenda, work };
}

/** Build a proposal from visibility-filtered work, canonical windows and actual ledger facts. */
export async function buildDailyProposal(
  input: BuildProposalInput,
): Promise<z.input<typeof proposalOut>> {
  const revision = input.row?.revision ?? 0;
  if (input.expectedRevision !== undefined && input.expectedRevision !== revision)
    throw new ConflictError('The planning draft changed before proposing', 'changed_elsewhere');
  const now = new Date(Math.ceil(Date.now() / 60_000) * 60_000);
  const started = performance.now();
  const cpuStarted = process.cpuUsage();
  const times: StageTimes = {};
  const existing = existingSnapshot(input);
  const { dayStart, dayEnd, availability, actual, agenda, work } = await readProposalFacts(
    { ...input, draft: existing, now },
    times,
  );
  const readsDone = performance.now();
  let draft: DailyPlanSnapshot = existing ?? {
    date: input.date,
    finishAt: availability.finishAt,
    mainTaskId: null,
    tasks: [],
    sessions: [],
    settings: { startAt: availability.startAt },
  };
  const recorded = recordedTaskMinutes(actual);
  const activeTaskIds = activeTasks(actual);
  let candidates = proposalCandidates(work, {
    draft,
    dayEnd,
    recorded,
    recordedIntervals: recordedTaskIntervals(actual, now),
    activeTaskIds,
  });
  if (!existing)
    ({ draft, candidates } = await restoreLegacyTimeboxes({
      hubId: input.hubId,
      date: input.date,
      draft,
      candidates,
      recorded,
    }));
  const external = externalCommitments(
    agenda,
    dayStart,
    dayEnd,
    draft.settings?.ignoredAllDayEventIds ?? [],
  );
  const activeBusy = activeCommitments(actual, candidates, now);
  const result = proposeDailyPlan({
    draft,
    candidates: candidates.filter(
      (candidate) =>
        candidate.plannedMinutes > 0 &&
        (!candidate.active || draft.tasks.some((entry) => entry.taskId === candidate.taskId)),
    ),
    now: Math.max(
      dayStart.getTime(),
      now.getTime() < dayEnd.getTime() ? now.getTime() : dayEnd.getTime(),
    ),
    windows: availability.windows,
    busy: [...availability.busy, ...external, ...activeBusy, ...recordedCommitments(actual)],
    ...(input.maxPlannedMinutes !== undefined
      ? { maxPlannedMinutes: input.maxPlannedMinutes }
      : {}),
  });
  times['computeMs'] = Math.round(performance.now() - readsDone);
  // The whole process's processor time while this ran, so a wait can be told from work.
  const cpu = process.cpuUsage(cpuStarted);
  times['cpuMs'] = Math.round((cpu.user + cpu.system) / 1_000);
  reportSlowProposal(started, times, candidates.length);
  return {
    ...result,
    unplaced: result.unplaced.map((entry) => ({ ...entry })),
    changes: result.changes.map((entry) => ({ ...entry, taskIds: [...entry.taskIds] })),
    revision,
    startAt: availability.startAt,
    workScheduleMissing: availability.workScheduleMissing,
    fixedIntervals: [...availability.fixedIntervals],
    tasks: describedTasks(candidates, result),
  };
}
