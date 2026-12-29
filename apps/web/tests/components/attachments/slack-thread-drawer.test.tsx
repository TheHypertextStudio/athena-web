/**
 * Behavior tests for {@link SlackThreadRow} and {@link SlackThreadDrawer}.
 */
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  SlackThreadDrawer,
  type SlackThreadDetail,
} from '../../../src/components/attachments/slack-thread-drawer';
import { SlackThreadRow } from '../../../src/components/attachments/slack-thread-row';
import { makeQueryWrapper } from '../../support/query';

const BASE_THREAD: SlackThreadDetail = {
  attachmentId: 'att_slack_1',
  title: '#q1-launch thread',
  channelId: 'C456',
  channelName: 'q1-launch',
  teamId: 'T123',
  threadTs: '1700000000.000100',
  permalink: 'https://slack.example/archives/C456/p1700000000000100',
  authorDisplayName: 'Priya Patel',
  replyCount: 2,
  snippet: 'Confirm vendor booth manifest before Friday.',
  isSlackConnect: false,
  canReply: true,
  replyBlockedReason: null,
  messages: [
    {
      ts: '1700000000.000100',
      threadTs: null,
      authorId: 'U_PRIYA',
      authorName: 'Priya Patel',
      isBot: false,
      text: 'Confirm vendor booth manifest before Friday.',
      wrappedText:
        '<docket:external>Confirm vendor booth manifest before Friday.</docket:external>',
      sentAt: '2026-12-28T18:00:00.000Z',
    },
    {
      ts: '1700000060.000200',
      threadTs: '1700000000.000100',
      authorId: 'U_SAM',
      authorName: 'Sam Lee',
      isBot: false,
      text: 'Freight vendor confirmed the dock slot.',
      wrappedText: '<docket:external>Freight vendor confirmed the dock slot.</docket:external>',
      sentAt: '2026-12-28T18:01:00.000Z',
    },
  ],
  hasMore: false,
};

function mockJsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.restoreAllMocks();
});

afterEach(() => {
  cleanup();
});

describe('SlackThreadRow', () => {
  it('renders monochrome thread metadata and opens drawer on click', () => {
    const onOpen = vi.fn();
    render(
      <SlackThreadRow
        thread={{
          attachmentId: 'att_slack_1',
          channelName: 'q1-launch',
          authorDisplayName: 'Priya Patel',
          timestamp: '1700000000.000100',
          replyCount: 1,
          snippet: 'Confirm vendor booth manifest before Friday.',
        }}
        onOpen={onOpen}
      />,
    );

    expect(screen.getByText('#q1-launch')).toBeInTheDocument();
    expect(screen.getByText('Priya Patel')).toBeInTheDocument();
    expect(screen.getByText('1 reply')).toBeInTheDocument();
    expect(screen.getByText('Confirm vendor booth manifest before Friday.')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button'));
    expect(onOpen).toHaveBeenCalledWith('att_slack_1');
  });
});

describe('SlackThreadDrawer', () => {
  it('shows messages, Open in Slack link, and submits a reply when permitted', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((input, init) => {
      const url =
        typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      if (init?.method === 'POST' && url.endsWith('/reply')) {
        return Promise.resolve(
          mockJsonResponse({
            ok: true,
            attachmentId: 'att_slack_1',
            channelId: 'C456',
            threadTs: '1700000000.000100',
            messageTs: '1700000120.000300',
          }),
        );
      }
      return Promise.resolve(mockJsonResponse(BASE_THREAD));
    });

    const { wrapper } = makeQueryWrapper();
    render(
      <SlackThreadDrawer
        orgId="org_1"
        attachmentId="att_slack_1"
        open={true}
        onOpenChange={vi.fn()}
      />,
      { wrapper },
    );

    expect(await screen.findByText('Freight vendor confirmed the dock slot.')).toBeInTheDocument();
    const openLink = screen.getByRole('link', { name: 'Open in Slack' });
    expect(openLink).toHaveAttribute('href', BASE_THREAD.permalink);

    const input = screen.getByLabelText('Reply in Slack');
    fireEvent.change(input, { target: { value: 'Shipping label attached.' } });
    fireEvent.click(screen.getByRole('button', { name: 'Send reply' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/v1/orgs/org_1/attachments/att_slack_1/slack-thread/reply',
        expect.objectContaining({
          method: 'POST',
          body: JSON.stringify({ text: 'Shipping label attached.' }),
        }),
      );
    });
  });

  it('hides the reply composer and shows the blocked reason when cannot reply', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse({
        ...BASE_THREAD,
        isSlackConnect: true,
        canReply: false,
        replyBlockedReason: 'Replying to Slack Connect threads is not available yet.',
      }),
    );

    const { wrapper } = makeQueryWrapper();
    render(
      <SlackThreadDrawer
        orgId="org_1"
        attachmentId="att_slack_1"
        open={true}
        onOpenChange={vi.fn()}
      />,
      { wrapper },
    );

    expect(
      await screen.findByText('Replying to Slack Connect threads is not available yet.'),
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('Reply in Slack')).not.toBeInTheDocument();
  });

  it('shows application-owned error copy and retry control on load failure', async () => {
    vi.spyOn(globalThis, 'fetch').mockResolvedValue(
      mockJsonResponse({ code: 'internal', title: 'raw_slack_error_code_leak' }, 502),
    );

    const { wrapper } = makeQueryWrapper();
    render(
      <SlackThreadDrawer
        orgId="org_1"
        attachmentId="att_slack_1"
        open={true}
        onOpenChange={vi.fn()}
      />,
      { wrapper },
    );

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('Something went wrong on our side.');
    expect(alert).not.toHaveTextContent('raw_slack_error_code_leak');
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });

  it('unlinks thread non-destructively and invokes onUnlinked callback', async () => {
    const onUnlinked = vi.fn();
    const onOpenChange = vi.fn();
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockImplementation((_input, init) => {
      if (init?.method === 'DELETE') {
        return Promise.resolve(
          mockJsonResponse({
            id: 'att_slack_1',
            unlinked: true,
            archivedAt: '2026-12-29T00:00:00.000Z',
          }),
        );
      }
      return Promise.resolve(mockJsonResponse(BASE_THREAD));
    });

    const { wrapper } = makeQueryWrapper();
    render(
      <SlackThreadDrawer
        orgId="org_1"
        attachmentId="att_slack_1"
        open={true}
        onOpenChange={onOpenChange}
        onUnlinked={onUnlinked}
      />,
      { wrapper },
    );

    await screen.findByText('Freight vendor confirmed the dock slot.');
    fireEvent.click(screen.getByRole('button', { name: 'Unlink thread' }));

    await waitFor(() => {
      expect(fetchMock).toHaveBeenCalledWith(
        '/v1/orgs/org_1/attachments/att_slack_1/slack-thread',
        expect.objectContaining({ method: 'DELETE' }),
      );
      expect(onUnlinked).toHaveBeenCalledWith('att_slack_1');
      expect(onOpenChange).toHaveBeenCalledWith(false);
    });
  });
});
