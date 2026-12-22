import '@testing-library/jest-dom/vitest';

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkContext, WorkContextItem } from '../../src/components/today/use-work-context';
import { WorkingNow } from '../../src/components/today/working-now';

const calls = vi.hoisted(() => ({
  working: vi.fn(),
  read: vi.fn(),
  add: vi.fn(),
  upload: vi.fn(),
  save: vi.fn(),
  remove: vi.fn(),
}));
vi.mock('../../src/lib/api', () => ({
  api: {
    v1: {
      hub: { working: { $get: calls.working } },
      me: {
        'session-context': {
          $get: calls.read,
          $post: calls.add,
          files: { $post: calls.upload },
          ':itemId': { $delete: calls.remove, attachment: { $put: calls.save } },
        },
      },
    },
  },
}));
const push = vi.hoisted(() => vi.fn());
vi.mock('next/navigation', () => ({ useRouter: () => ({ push }) }));
vi.mock('../../src/components/org-chip', () => ({ OrgChip: () => null }));

const ORG = '01JQ000000000000000000000A';
const STARTED = '2026-12-22T17:00:00.000Z';
const TARGET = { kind: 'claim', id: 'claim-1' };

function item(id: string, overrides: Partial<WorkContextItem> = {}): WorkContextItem {
  return {
    id,
    kind: 'text',
    title: id,
    text: id,
    url: null,
    file: null,
    addedBy: 'Priya',
    createdAt: STARTED,
    attachmentId: null,
    ...overrides,
  };
}

/** What the server holds; reads return it as it is at that moment. */
let held: WorkContext;

const task = { id: 'task-1', organizationId: ORG, title: 'Fix the import' };
const claim = {
  claimId: 'claim-1',
  organizationId: ORG,
  agent: { actorId: null, name: 'Claude Code', spawnLabel: null },
  task,
  claimedAt: STARTED,
  lastActivityAt: STARTED,
};

function show(working: Record<string, unknown> = { claims: [claim] }): void {
  calls.working.mockImplementation(() =>
    Promise.resolve(Response.json({ items: [], total: 0, ...working })),
  );
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <WorkingNow orgName={() => 'Acme'} />
    </QueryClientProvider>,
  );
}

async function openContext() {
  await userEvent.click(await screen.findByRole('button', { name: 'Add context' }));
  return within(await screen.findByRole('dialog', { name: 'Context for “Fix the import”' }));
}

beforeEach(() => {
  held = { items: [], canAdd: true, canSave: true };
  calls.read.mockImplementation(() => Promise.resolve(Response.json(held)));
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('Add context on a Working row', () => {
  it('adds a pasted note, shows it, and empties the field without opening the Task', async () => {
    calls.add.mockImplementation(() => {
      held = { ...held, items: [item('No Fridays')] };
      return Promise.resolve(Response.json(item('No Fridays'), { status: 201 }));
    });
    show();
    const dialog = await openContext();
    const field = await dialog.findByLabelText('Note or link');
    await userEvent.type(field, '  No Fridays ');
    await userEvent.click(dialog.getByRole('button', { name: 'Add' }));

    expect(await dialog.findByText('No Fridays')).toBeVisible();
    expect(dialog.getByText('Added by Priya')).toBeVisible();
    await waitFor(() => {
      expect(field).toHaveValue('');
    });
    expect(calls.add).toHaveBeenCalledWith({
      json: { target: TARGET, content: { kind: 'text', text: 'No Fridays' } },
    });
    expect(push).not.toHaveBeenCalled();
  });

  it('keeps a pasted web address as a link', async () => {
    calls.add.mockResolvedValue(Response.json(item('x'), { status: 201 }));
    show();
    const dialog = await openContext();
    await userEvent.type(await dialog.findByLabelText('Note or link'), 'https://example.com/a');
    await userEvent.click(dialog.getByRole('button', { name: 'Add' }));
    await waitFor(() => {
      expect(calls.add).toHaveBeenCalledWith({
        json: { target: TARGET, content: { kind: 'url', url: 'https://example.com/a' } },
      });
    });
  });

  it('adds a chosen file', async () => {
    calls.upload.mockResolvedValue(Response.json(item('f'), { status: 201 }));
    show();
    const dialog = await openContext();
    const file = new File(['a,b'], 'costs.csv', { type: 'text/csv' });
    await userEvent.upload(await dialog.findByLabelText('File to add'), file);
    await waitFor(() => {
      expect(calls.upload).toHaveBeenCalledWith({ form: { ...TARGET, file } });
    });
  });

  it('saves an item to the task and removes another', async () => {
    held = { ...held, items: [item('Floor plan'), item('Old note')] };
    calls.save.mockImplementation(() => {
      held = { ...held, items: [item('Floor plan', { attachmentId: 'a1' }), item('Old note')] };
      return Promise.resolve(Response.json(held.items[0]));
    });
    calls.remove.mockImplementation(() => {
      held = { ...held, items: held.items.slice(0, 1) };
      return Promise.resolve(new Response(null, { status: 204 }));
    });
    show();
    const dialog = await openContext();
    const choose = async (title: string, action: string) => {
      const menu = { name: `More actions for ${title}` };
      await userEvent.click(await dialog.findByRole('button', menu));
      await userEvent.click(await screen.findByRole('menuitem', { name: action }));
    };
    await choose('Floor plan', 'Save to task');
    expect(await dialog.findByText('Added by Priya. Saved to task.')).toBeVisible();
    expect(calls.save).toHaveBeenCalledWith({ param: { itemId: 'Floor plan' } });

    await choose('Old note', 'Remove');
    await waitFor(() => {
      expect(dialog.queryByText('Old note')).not.toBeInTheDocument();
    });
  });

  it('only shows context to someone who cannot change the task', async () => {
    held = { items: [item('Floor plan')], canAdd: false, canSave: false };
    show();
    const dialog = await openContext();
    expect(await dialog.findByText('Floor plan')).toBeVisible();
    expect(dialog.queryByLabelText('Note or link')).not.toBeInTheDocument();
    expect(dialog.queryByRole('button', { name: /More actions/ })).not.toBeInTheDocument();
  });

  it('is not offered once a machine has taken the work with its instructions', async () => {
    show({
      items: [
        {
          sessionId: 's1',
          executorKind: 'athena',
          organizationId: ORG,
          status: 'running',
          agent: { actorId: null, name: 'Athena', spawnLabel: null },
          task,
          currentStep: null,
          currentStepAt: null,
          startedAt: STARTED,
          questionId: null,
          lattice: { machineName: 'Mac Studio', state: 'submitted' },
        },
      ],
    });
    expect(await screen.findByText('Fix the import')).toBeVisible();
    expect(screen.queryByRole('button', { name: 'Add context' })).not.toBeInTheDocument();
  });
});
