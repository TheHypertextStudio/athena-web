import '@testing-library/jest-dom/vitest';

import type { HubTaskItem, HubTodayOut } from '../../src/lib/contracts/hub';
import type { NeedsYouItem, NeedsYouQueue } from '../../src/components/today/needs-you-items';
import { dismissAllNotices, Toaster } from '@docket/ui/components';
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { JSX } from 'react';

import { withoutReviews } from '../../src/components/today/agent-reviews';
import NeedsAttention from '../../src/components/today/needs-attention';
import { queryKeys } from '../../src/lib/query';

/** The one prop the stand-in chip draws. */
interface OrgChipStub {
  readonly name: string;
}

/** The RPC client's argument for a JSON write. */
interface JsonCall {
  readonly json: unknown;
}

const calls = vi.hoisted(() => ({
  defer: vi.fn(),
  resume: vi.fn(),
  delegate: vi.fn(),
  context: vi.fn(),
  answers: vi.fn(),
  acceptances: vi.fn(),
}));

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: vi.fn() }) }));
vi.mock('../../src/components/org-chip', () => ({
  OrgChip: ({ name }: OrgChipStub) => <span>{name}</span>,
}));
vi.mock('@/lib/auth-client', () => ({ useSession: () => ({ data: { user: { id: 'me' } } }) }));
vi.mock('@/lib/api', () => {
  const page = (items: readonly unknown[]) => () => Promise.resolve(Response.json({ items }));
  const member = (actorId: string, displayName: string, userId: string): unknown => ({
    actorId,
    displayName,
    userId,
    avatar: null,
    status: 'active',
    roleId: null,
  });
  const post = (record: (json: unknown) => Response) => ({
    $post: ({ json }: JsonCall) => Promise.resolve(record(json)),
  });
  return {
    api: {
      v1: {
        hub: {
          'needs-you': {
            deferrals: post(calls.defer),
            returns: post(calls.resume),
            delegations: post(calls.delegate),
            context: post(calls.context),
            answers: post(calls.answers),
            acceptances: post(calls.acceptances),
          },
        },
        orgs: {
          ':orgId': {
            members: { $get: page([member('a-me', 'Me', 'me'), member('a-p', 'Priya', 'p')]) },
            roles: { $get: page([]) },
          },
        },
      },
    },
  };
});

const DATE = '2026-10-06';
const task = {
  id: '01JQ00000000000000000000T1',
  organizationId: '01JQ000000000000000000000A',
  title: 'Send the donor notes',
  summary: null,
  state: 'todo',
  stateType: 'unstarted',
  dueDate: null,
} as unknown as HubTaskItem;
const review = {
  kind: 'review',
  claimId: 'claim-1',
  organizationId: task.organizationId,
  agent: { actorId: 'bot', name: 'Notes bot', spawnLabel: null },
  task: { id: task.id, organizationId: task.organizationId, title: task.title },
  requestedAt: '2026-10-06T10:00:00.000Z',
  summary: 'Drafted 12 notes.',
  context: null,
  contextUnavailable: false,
  resources: [],
} as unknown as NeedsYouItem;
const request = {
  kind: 'context_request',
  requestId: 'req-1',
  organizationId: task.organizationId,
  agent: { actorId: 'bot', name: 'Notes bot', spawnLabel: null },
  from: { actorId: 'a-p', name: 'Priya' },
  requestedAt: '2026-10-06T10:00:00.000Z',
  title: 'Renew the venue contract',
  detail: 'Sign for **two years**.',
  note: 'What did we pay last year?',
} as unknown as NeedsYouItem;
const blocked = {
  ...review,
  kind: 'blocked',
  reason: 'Which date should I ask for?',
  summary: 'Drafted the email to the venue.',
} as unknown as NeedsYouItem;

const decision = {
  kind: 'decision',
  sessionId: 'session-1',
  proposalGroupId: 'g1',
  task: { id: task.id, organizationId: task.organizationId, title: task.title },
  items: [{ summary: 'Send 38 emails' }, { summary: 'Mark the task done' }],
  rationale: 'The notes are ready to send.',
  context: null,
  contextUnavailable: false,
  resources: [],
} as unknown as NeedsYouItem;

/** The section reading the same two cached queries Today reads. */
function Page(): JSX.Element {
  const queue = useQuery<NeedsYouQueue>({ queryKey: queryKeys.hubNeedsYou(), enabled: false });
  const today = useQuery<HubTodayOut>({ queryKey: queryKeys.today(DATE), enabled: false });
  const waiting = queue.data?.items ?? [];
  return (
    <NeedsAttention
      approvals={withoutReviews(today.data?.needsAttention.approvals ?? [], waiting)}
      blocked={[]}
      dueToday={[]}
      orgName={() => 'Acme'}
      waiting={waiting}
      date={DATE}
      displayTimezone="America/Los_Angeles"
    />
  );
}

function open(items: readonly NeedsYouItem[], approvals: readonly HubTaskItem[]): void {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  client.setQueryData(queryKeys.hubNeedsYou(), { items, total: items.length });
  client.setQueryData(queryKeys.today(DATE), { needsAttention: { approvals } });
  render(
    <QueryClientProvider client={client}>
      <Page />
      <Toaster />
    </QueryClientProvider>,
  );
}

async function choose(name: string): Promise<void> {
  fireEvent.keyDown(screen.getByRole('button', { name: `More actions for ${task.title}` }), {
    key: 'Enter',
  });
  fireEvent.click(await screen.findByRole('menuitem', { name }));
}

const reviewRef = { kind: 'review', claimId: 'claim-1' };

function deferredResponse(
  level: 'none' | 'warn' | 'reason_required' = 'none',
  itemDeferrals = 1,
  recentDecisionDeferrals = 1,
): Response {
  return Response.json({
    deferCount: itemDeferrals,
    friction: { level, itemDeferrals, recentDecisionDeferrals },
  });
}

beforeEach(() => {
  for (const call of Object.values(calls)) {
    call.mockReset().mockImplementation(() => new Response(null, { status: 204 }));
  }
  calls.defer.mockImplementation(() => deferredResponse());
});
afterEach(() => {
  dismissAllNotices();
  cleanup();
});

it('defers a row, takes it off the page, and brings it back with Undo', async () => {
  open([review], [task]);
  await choose('For 1 hour');

  await waitFor(() => {
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
  });
  expect(calls.defer).toHaveBeenCalledWith({
    item: reviewRef,
    until: expect.stringMatching(/Z$/) as string,
  });
  fireEvent.click(await screen.findByRole('button', { name: 'Undo' }));
  await waitFor(() => {
    expect(calls.resume).toHaveBeenCalledWith({ item: reviewRef });
  });
});

it('puts the row back when the defer fails', async () => {
  calls.defer.mockImplementation(() => new Response('{}', { status: 500 }));
  open([review], [task]);
  await choose('Until tomorrow morning');

  expect(await screen.findByText('Something went wrong on our side.')).toBeInTheDocument();
  expect(screen.getByRole('heading', { name: /Needs attention/ })).toBeInTheDocument();
});

it('warns in the notice when the person has deferred three or more items in 24 hours', async () => {
  calls.defer.mockImplementation(() => deferredResponse('warn', 1, 3));
  open([review], [task]);
  await choose('For 1 hour');

  expect(await screen.findByText("You've snoozed 3 items in the last 24 hours.")).toBeVisible();
  expect(screen.getByRole('button', { name: 'Undo' })).toBeVisible();
});

it('keeps the row and asks why on a third deferral, then sends the reason', async () => {
  calls.defer
    .mockImplementationOnce(
      () =>
        new Response(
          JSON.stringify({
            type: 'about:blank',
            title: 'Give a reason to move this task again.',
            status: 409,
            code: 'defer_reason_required',
          }),
          { status: 409, headers: { 'content-type': 'application/problem+json' } },
        ),
    )
    .mockImplementationOnce(() => deferredResponse('reason_required', 3, 3));
  open([{ ...review, deferCount: 2 }], [task]);

  expect(screen.getByText('Snoozed 2 times. Next time, Docket asks why.')).toBeVisible();
  await choose('For 1 hour');

  const dialog = await screen.findByRole('dialog', { name: `Why snooze “${task.title}” again?` });
  expect(
    screen.getByRole('heading', { name: /Needs attention/, hidden: true }),
  ).toBeInTheDocument();
  expect(within(dialog).getByLabelText('Private note')).toBeVisible();
  fireEvent.click(within(dialog).getByRole('radio', { name: 'Needs more information' }));
  fireEvent.change(within(dialog).getByLabelText('Private note'), {
    target: { value: 'Waiting on finance.' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Snooze' }));

  await waitFor(() => {
    expect(calls.defer).toHaveBeenLastCalledWith({
      item: reviewRef,
      until: expect.stringMatching(/Z$/) as string,
      reason: { kind: 'needs_info', note: 'Waiting on finance.' },
    });
  });
  await waitFor(() => {
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
  });
});

it('asks for a time later than now before deferring to a picked time', async () => {
  open([review], [task]);
  await choose('Pick a time');
  const dialog = await screen.findByRole('dialog', { name: 'Snooze until' });
  fireEvent.change(within(dialog).getByLabelText('Date and time'), {
    target: { value: '2020-01-01T09:00' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Snooze' }));

  expect(await within(dialog).findByText('Choose a time later than now.')).toBeInTheDocument();
  expect(calls.defer).not.toHaveBeenCalled();
});

it('asks Athena unless a teammate is chosen, and never lists the person themselves', async () => {
  open([review], [task]);
  await choose('Ask for context');
  const dialog = await screen.findByRole('dialog', { name: 'Ask for context' });
  fireEvent.click(within(dialog).getByLabelText('Who to ask'));
  expect(await screen.findByRole('option', { name: /Priya/ })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: 'Me' })).not.toBeInTheDocument();
  const priya = screen.getByRole('option', { name: /Priya/ });
  fireEvent.click(within(priya).getByRole('button'));
  fireEvent.change(within(dialog).getByLabelText(/What do you want to know/), {
    target: { value: 'Who approved the list?' },
  });
  fireEvent.click(within(dialog).getByRole('button', { name: 'Ask' }));

  await waitFor(() => {
    expect(calls.delegate).toHaveBeenCalledWith({
      item: reviewRef,
      to: { kind: 'member', actorId: 'a-p' },
      note: 'Who approved the list?',
    });
  });
  expect(await screen.findByText('Asked Priya for context')).toBeInTheDocument();
});

it('says what an approval allows and why', () => {
  open([decision], [task]);

  const rows = screen.getByLabelText('Approvals');
  expect(within(rows).getByText('Send 38 emails')).toBeInTheDocument();
  expect(within(rows).getByText('Mark the task done')).toBeInTheDocument();
  expect(within(rows).getByText('The notes are ready to send.')).toBeInTheDocument();
});

it('shows context in full under the row it was asked for', () => {
  const answered = {
    ...review,
    context: {
      from: { actorId: 'a-p', name: 'Priya' },
      summary: 'The board approved it.\n\nThe list is final.',
      at: '2026-10-06T11:00:00.000Z',
      sources: [],
    },
  } as unknown as NeedsYouItem;
  open([answered], [task]);

  const rows = screen.getByLabelText('Review');
  expect(rows).toHaveTextContent('Context from Priya');
  expect(rows).toHaveTextContent('The board approved it.');
  expect(rows).toHaveTextContent('The list is final.');
});

it('links the files and links on the Task once, even when two items share it', () => {
  const resources = [
    { id: 'a1', organizationId: task.organizationId, kind: 'file', title: 'Donor list.csv' },
    { id: 'a2', organizationId: task.organizationId, kind: 'url', title: 'Venue contract' },
  ];
  open(
    [
      { ...decision, resources },
      { ...decision, proposalGroupId: 'g2', resources },
    ] as NeedsYouItem[],
    [task],
  );

  const links = within(screen.getByRole('list', { name: 'Resources' })).getAllByRole('link');
  expect(links.map((link) => [link.textContent, link.getAttribute('href')])).toEqual([
    ['Donor list.csv', `/orgs/${task.organizationId}/library/attachment/a1`],
    ['Venue contract', `/orgs/${task.organizationId}/library/attachment/a2`],
  ]);
});

it('shows the whole summary of finished work, apart from approvals', () => {
  const other = {
    ...task,
    id: '01JQ00000000000000000000T2',
    title: 'Book the venue',
  } as unknown as HubTaskItem;
  const summary = 'Drafted 12 notes.\n\nTwo donors have no address.';
  open([{ ...review, summary } as NeedsYouItem], [task, other]);

  const rows = screen.getByLabelText('Review');
  expect(within(rows).getByRole('link', { name: task.title })).toHaveAttribute(
    'href',
    `/orgs/${task.organizationId}/tasks/${task.id}`,
  );
  expect(rows).toHaveTextContent('Notes bot');
  expect(rows).toHaveTextContent('Drafted 12 notes.');
  expect(rows).toHaveTextContent('Two donors have no address.');
  const approvals = screen.getByLabelText('Approvals');
  expect(approvals).toHaveTextContent('Book the venue');
  expect(approvals).not.toHaveTextContent(task.title);
});

it('keeps an approval for a Task that also has finished work to check', () => {
  open([review, decision], [task]);

  expect(screen.getByLabelText('Review')).toHaveTextContent('Drafted 12 notes.');
  expect(screen.getByLabelText('Approvals')).toHaveTextContent('Send 38 emails');
});

it('marks finished work done from its row', async () => {
  open([review], [task]);
  fireEvent.click(screen.getByRole('button', { name: `Mark ${task.title} done` }));

  await waitFor(() => {
    expect(calls.acceptances).toHaveBeenCalledWith({ claimId: 'claim-1' });
  });
  await waitFor(() => {
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
  });
});

it('sends finished work back with what should change', async () => {
  open([review], [task]);
  const back = screen.getByRole('button', { name: 'Send back' });
  expect(back).toBeDisabled();
  fireEvent.change(screen.getByLabelText(`What should change in ${task.title}?`), {
    target: { value: 'Thank them for last year too.' },
  });
  fireEvent.click(back);

  await waitFor(() => {
    expect(calls.answers).toHaveBeenCalledWith({
      claimId: 'claim-1',
      answer: 'Thank them for last year too.',
    });
  });
  await waitFor(() => {
    expect(screen.queryByText('Needs attention')).not.toBeInTheDocument();
  });
});

it('says when nobody answered', () => {
  open([{ ...review, contextUnavailable: true } as NeedsYouItem], [task]);
  expect(screen.getByLabelText('Review')).toHaveTextContent('Nobody answered your request');
});

it('lets a person answer a teammate who asked for context', async () => {
  open([request], []);
  const group = screen.getByLabelText('Asked of you');
  expect(within(group).getByText('What did we pay last year?')).toBeInTheDocument();
  expect(group).toHaveTextContent('Priya, about Renew the venue contract');
  expect(group).toHaveTextContent('Sign for two years.');

  const send = within(group).getByRole('button', { name: 'Send' });
  expect(send).toBeDisabled();
  fireEvent.change(within(group).getByLabelText('Reply to Priya about Renew the venue contract'), {
    target: { value: '$4,200 for the year.' },
  });
  fireEvent.click(send);

  await waitFor(() => {
    expect(calls.context).toHaveBeenCalledWith({
      requestId: 'req-1',
      summary: '$4,200 for the year.',
    });
  });
  await waitFor(() => {
    expect(screen.queryByLabelText('Asked of you')).not.toBeInTheDocument();
  });
});

it('lets a person answer an agent that had to stop', async () => {
  open([blocked], []);
  const group = screen.getByLabelText('Asked of you');
  expect(within(group).getByText('Which date should I ask for?')).toBeInTheDocument();
  expect(group).toHaveTextContent('Notes bot, about Send the donor notes');
  expect(group).toHaveTextContent('Drafted the email to the venue.');
  expect(within(group).getByRole('link', { name: task.title })).toHaveAttribute(
    'href',
    `/orgs/${task.organizationId}/tasks/${task.id}`,
  );

  fireEvent.change(within(group).getByLabelText(`Reply to Notes bot about ${task.title}`), {
    target: { value: 'March 14.' },
  });
  fireEvent.click(within(group).getByRole('button', { name: 'Send' }));

  await waitFor(() => {
    expect(calls.answers).toHaveBeenCalledWith({ claimId: 'claim-1', answer: 'March 14.' });
  });
  await waitFor(() => {
    expect(screen.queryByLabelText('Asked of you')).not.toBeInTheDocument();
  });
});

it("defers an agent's question", async () => {
  open([blocked], []);
  await choose('For 1 hour');

  await waitFor(() => {
    expect(calls.defer).toHaveBeenCalledWith({
      item: { kind: 'blocked', claimId: 'claim-1' },
      until: expect.stringMatching(/Z$/) as string,
    });
  });
});

it('keeps a reply that did not send', async () => {
  calls.context.mockImplementation(() => new Response('{}', { status: 500 }));
  open([request], []);
  const field = screen.getByLabelText('Reply to Priya about Renew the venue contract');
  fireEvent.change(field, { target: { value: 'About $4,200.' } });
  fireEvent.keyDown(field, { key: 'Enter', metaKey: true });

  await waitFor(() => {
    expect(calls.context).toHaveBeenCalled();
  });
  await waitFor(() => {
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled();
  });
  expect(field).toHaveValue('About $4,200.');
});
