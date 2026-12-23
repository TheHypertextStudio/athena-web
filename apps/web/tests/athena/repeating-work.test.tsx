import '@testing-library/jest-dom/vitest';

import type { AthenaAssignmentOut, AthenaTriggerOut } from '@docket/athena/athena-contract';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { makeQueryWrapper, okResponse } from '../support/query';

const mocks = vi.hoisted(() => ({
  list: vi.fn(),
  post: vi.fn(),
  patch: vi.fn(),
  remove: vi.fn(),
}));

vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      me: {
        athena: {
          assignments: {
            $get: mocks.list,
            ':id': {
              triggers: {
                $post: mocks.post,
                ':triggerId': { $patch: mocks.patch, $delete: mocks.remove },
              },
            },
          },
        },
      },
    },
  },
}));

import { AthenaRepeatingWork } from '../../src/components/athena/athena-repeating-work';
import { RepeatMenuItems } from '../../src/components/athena/repeat-menu';
import { useAssignmentRepeat } from '../../src/components/athena/use-assignment-repeat';
import { DropdownMenu, DropdownMenuContent } from '@docket/ui/primitives';
import {
  intervalLabel,
  nextRunLabel,
  NO_REPEAT,
  ON_CHANGE,
  repeatLabel,
  repeatValue,
} from '../../src/lib/athena/repeats';

const DAY = 1_440;

type TriggerFixture = Omit<Partial<AthenaTriggerOut>, 'id'> & { readonly id?: string };

function trigger(overrides: TriggerFixture = {}): AthenaTriggerOut {
  return {
    id: 'trigger_1',
    assignmentId: 'assignment_1',
    type: 'scheduled',
    eventKinds: [],
    scheduleMinutes: DAY,
    cooldownMinutes: 5,
    enabled: true,
    lastTriggeredAt: null,
    nextRunAt: '2026-12-24T17:00:00.000Z',
    createdAt: '2026-12-22T17:00:00.000Z',
    ...overrides,
  } as AthenaTriggerOut;
}

function assignment(triggers: readonly AthenaTriggerOut[] = [trigger()]): AthenaAssignmentOut {
  return {
    id: 'assignment_1',
    organizationId: 'workspace_1',
    entityType: 'task',
    entityId: 'task_1',
    entityTitle: 'Send the grant report',
    objective: 'Draft a status comment.',
    status: 'active',
    activeSessionId: 'session_1',
    pausedReason: null,
    triggers,
    createdAt: '2026-12-22T17:00:00.000Z',
    updatedAt: '2026-12-22T17:00:00.000Z',
  } as unknown as AthenaAssignmentOut;
}

/** The Repeat choices for one assignment, already open. */
function OpenRepeatMenu() {
  const repeat = useAssignmentRepeat('assignment_1');
  return (
    <DropdownMenu open>
      <DropdownMenuContent>
        <RepeatMenuItems repeat={repeat} />
      </DropdownMenuContent>
    </DropdownMenu>
  );
}

function openMenu(items: readonly AthenaAssignmentOut[]): void {
  mocks.list.mockResolvedValue(okResponse({ items, nextCursor: null }));
  for (const write of [mocks.post, mocks.patch, mocks.remove]) {
    write.mockResolvedValue(okResponse({}));
  }
  render(<OpenRepeatMenu />, { wrapper: makeQueryWrapper().wrapper });
}

afterEach(() => {
  cleanup();
  vi.resetAllMocks();
});

describe('repeating work', () => {
  it('names the work, how often it runs, and links to it', () => {
    render(<AthenaRepeatingWork assignments={[assignment()]} />, {
      wrapper: makeQueryWrapper().wrapper,
    });
    const list = screen.getByRole('region', { name: 'Repeating' });
    expect(within(list).getByRole('link', { name: /Send the grant report/ })).toHaveAttribute(
      'href',
      expect.stringContaining('task_1'),
    );
    expect(within(list).getByText(/^Every day · /)).toBeInTheDocument();
  });

  it('says when a repeat is paused', () => {
    render(<AthenaRepeatingWork assignments={[assignment([trigger({ enabled: false })])]} />, {
      wrapper: makeQueryWrapper().wrapper,
    });
    expect(screen.getByText('Every day · Paused')).toBeInTheDocument();
  });

  it('shows nothing when no work repeats', () => {
    const { container } = render(<AthenaRepeatingWork assignments={[]} />);
    expect(container).toBeEmptyDOMElement();
  });
});

describe('the Repeat menu', () => {
  it('starts a schedule for work that ran once', async () => {
    openMenu([]);
    expect(await screen.findByRole('menuitemradio', { name: 'Does not repeat' })).toBeChecked();
    expect(screen.queryByRole('menuitem', { name: 'Pause repeating' })).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Every week' }));
    await waitFor(() => {
      expect(mocks.post).toHaveBeenCalledWith({
        param: { id: 'assignment_1' },
        json: { type: 'scheduled', scheduleMinutes: 7 * DAY, cooldownMinutes: 5 },
      });
    });
  });

  it('changes the schedule in place and drops anything else that starts the work', async () => {
    openMenu([
      assignment([
        trigger(),
        trigger({ id: 'trigger_2', type: 'event', scheduleMinutes: null, nextRunAt: null }),
      ]),
    ]);
    await waitFor(() => {
      expect(screen.getByRole('menuitemradio', { name: 'Every day' })).toBeChecked();
    });
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Every hour' }));
    await waitFor(() => {
      expect(mocks.patch).toHaveBeenCalledWith({
        param: { id: 'assignment_1', triggerId: 'trigger_1' },
        json: { scheduleMinutes: 60, enabled: true },
      });
      expect(mocks.remove).toHaveBeenCalledExactlyOnceWith({
        param: { id: 'assignment_1', triggerId: 'trigger_2' },
      });
    });
  });

  it('stops repeating without touching the work', async () => {
    openMenu([assignment()]);
    await screen.findByRole('menuitem', { name: 'Pause repeating' });
    fireEvent.click(screen.getByRole('menuitemradio', { name: 'Does not repeat' }));
    await waitFor(() => {
      expect(mocks.remove).toHaveBeenCalledWith({
        param: { id: 'assignment_1', triggerId: 'trigger_1' },
      });
    });
    expect(mocks.patch).not.toHaveBeenCalled();
  });

  it.each([
    [true, 'Pause repeating'],
    [false, 'Resume repeating'],
  ])('with enabled %s offers %s', async (enabled, name) => {
    openMenu([assignment([trigger({ enabled })])]);
    fireEvent.click(await screen.findByRole('menuitem', { name }));
    await waitFor(() => {
      expect(mocks.patch).toHaveBeenCalledWith({
        param: { id: 'assignment_1', triggerId: 'trigger_1' },
        json: { enabled: !enabled },
      });
    });
  });

  it('keeps an interval that was set somewhere else', async () => {
    openMenu([assignment([trigger({ scheduleMinutes: 90 })])]);
    await waitFor(() => {
      expect(screen.getByRole('menuitemradio', { name: 'Every 90 minutes' })).toBeChecked();
    });
  });
});

describe('repeat words', () => {
  it('gives the time of a run within a day and the date of a later one', () => {
    const at = (hours: number) =>
      nextRunLabel(
        assignment([
          trigger({ nextRunAt: new Date(Date.now() + hours * 3_600_000).toISOString() }),
        ]),
      );
    expect(at(3)).toMatch(/\d:\d\d/);
    expect(at(72)).not.toMatch(/:/);
  });

  it.each([
    [1, 'Every minute'],
    [60, 'Every hour'],
    [180, 'Every 3 hours'],
    [DAY, 'Every day'],
    [14 * DAY, 'Every 2 weeks'],
  ])('puts %i minutes as %s', (minutes, label) => {
    expect(intervalLabel(minutes)).toBe(label);
  });

  it('describes work that runs when its subject changes', () => {
    const onChange = assignment([
      trigger({ type: 'event', scheduleMinutes: null, nextRunAt: null }),
    ]);
    expect(repeatValue(onChange)).toBe(ON_CHANGE);
    expect(repeatLabel(onChange)).toBe('When it changes');
    expect(nextRunLabel(onChange)).toBeNull();
    expect(repeatValue(undefined)).toBe(NO_REPEAT);
  });
});
