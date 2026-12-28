import { describe, expect, it } from 'vitest';

import { proposeDailyPlan, type ProposalCandidate } from '../src/daily-proposal';

const DAY_START = Date.parse('2026-06-01T09:00:00.000Z');
const DAY_END = Date.parse('2026-06-01T17:00:00.000Z');

function candidate(id: string, minutes: number): ProposalCandidate {
  return {
    taskId: id,
    organizationId: 'org_1',
    projectId: null,
    title: `Task ${id}`,
    plannedMinutes: minutes,
    durationSource: 'estimate',
    selectionSource: 'explicit',
    blockerIds: [],
  };
}

describe('proposeDailyPlan maxPlannedMinutes', () => {
  it('caps future automatic allocations to maxPlannedMinutes', () => {
    const result = proposeDailyPlan({
      draft: {
        date: '2026-06-01',
        finishAt: new Date(DAY_END).toISOString(),
        mainTaskId: null,
        tasks: [],
        sessions: [],
        settings: { startAt: new Date(DAY_START).toISOString(), bufferPercent: 0 },
      },
      candidates: [candidate('a', 60), candidate('b', 60), candidate('c', 60)],
      now: DAY_START,
      windows: [{ start: DAY_START, end: DAY_END, date: '2026-06-01', kind: 'desk' }],
      busy: [],
      maxPlannedMinutes: 90,
    });
    const totalAllocated = result.draft.sessions.reduce(
      (sum, session) =>
        sum + session.allocations.reduce((inner, alloc) => inner + alloc.plannedMinutes, 0),
      0,
    );
    expect(totalAllocated).toBe(90);
    expect(result.unplaced.length).toBeGreaterThan(0);
    expect(result.unplaced.every((item) => item.reason === 'insufficient_time')).toBe(true);
  });

  it('accounts for already preserved future sessions before allocating more time', () => {
    const result = proposeDailyPlan({
      draft: {
        date: '2026-06-01',
        finishAt: new Date(DAY_END).toISOString(),
        mainTaskId: 'a',
        tasks: [
          {
            taskId: 'a',
            organizationId: 'org_1',
            plannedMinutes: 60,
            sort: 0,
            selectionSource: 'explicit',
            durationSource: 'edited',
            durationResolved: true,
          },
        ],
        sessions: [
          {
            id: 'pinned-1',
            startsAt: new Date(DAY_START).toISOString(),
            endsAt: new Date(DAY_START + 60 * 60_000).toISOString(),
            allocations: [{ taskId: 'a', plannedMinutes: 60 }],
            pinned: true,
            placementSource: 'manual',
          },
        ],
        settings: { startAt: new Date(DAY_START).toISOString(), bufferPercent: 0 },
      },
      candidates: [candidate('a', 60), candidate('b', 60)],
      now: DAY_START,
      windows: [{ start: DAY_START, end: DAY_END, date: '2026-06-01', kind: 'desk' }],
      busy: [],
      maxPlannedMinutes: 90,
    });
    const totalAllocated = result.draft.sessions.reduce(
      (sum, session) =>
        sum + session.allocations.reduce((inner, alloc) => inner + alloc.plannedMinutes, 0),
      0,
    );
    expect(totalAllocated).toBe(90);
    expect(result.unplaced).toEqual([
      { taskId: 'b', remainingMinutes: 30, reason: 'insufficient_time' },
    ]);
  });
});
