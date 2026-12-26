import type { ProgramWorkOut } from '@docket/work/program-contract';
import { describe, expect, it } from 'vitest';

import { programFlowMetrics } from '../../../src/components/programs/flow-metrics';

const NOW = Date.parse('2026-12-26T12:00:00.000Z');
const RECENT = '2026-12-20T12:00:00.000Z';
const OLD = '2026-11-01T12:00:00.000Z';

describe('programFlowMetrics', () => {
  it('counts trailing 28-day completions and open tasks in the current cycle', () => {
    const work = {
      groups: [
        {
          cycle: {
            id: 'cycle-current',
            name: 'December',
            displayName: 'December',
            number: 1,
            isCurrent: true,
          },
          segments: [
            {
              project: { id: 'project-1', name: 'Launch' },
              tasks: [
                { state: 'doing', completedAt: null },
                { state: 'queued', completedAt: null },
                { state: 'done', completedAt: RECENT },
                { state: 'canceled', completedAt: null },
              ],
            },
          ],
        },
        {
          cycle: {
            id: 'cycle-old',
            name: 'November',
            displayName: 'November',
            number: 0,
            isCurrent: false,
          },
          segments: [
            {
              project: { id: 'project-1', name: 'Launch' },
              tasks: [
                { state: 'doing', completedAt: null },
                { state: 'done', completedAt: OLD },
              ],
            },
          ],
        },
        {
          cycle: { id: null },
          segments: [{ project: { id: null }, tasks: [{ state: 'backlog', completedAt: null }] }],
        },
      ],
    } as unknown as ProgramWorkOut;

    expect(
      programFlowMetrics(
        work,
        (state) => {
          const categories: Record<
            string,
            'started' | 'unstarted' | 'completed' | 'canceled' | 'backlog'
          > = {
            doing: 'started',
            queued: 'unstarted',
            done: 'completed',
            canceled: 'canceled',
            backlog: 'backlog',
          };
          return categories[state] ?? 'backlog';
        },
        NOW,
      ),
    ).toEqual({ inFlight: 2, queued: 2, doneLast28Days: 1, inCurrentCycle: 2 });
  });

  it('uses zeros while the deferred work read has not arrived', () => {
    expect(programFlowMetrics(undefined, () => 'backlog', NOW)).toEqual({
      inFlight: 0,
      queued: 0,
      doneLast28Days: 0,
      inCurrentCycle: 0,
    });
  });
});
