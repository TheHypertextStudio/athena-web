/**
 * `@docket/api` — HTTP route tests for `slack_thread` attachment endpoints.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActorCtx, AppEnv, AuthSession } from '../../src/context';
import { onError } from '../../src/error';
import type * as CaptureModule from '../../src/services/slack/capture';
import type {
  SlackThreadReadOut,
  SlackThreadReplyOut,
  SlackThreadUnlinkOut,
} from '../../src/services/slack/capture';

const captureMocks = vi.hoisted(() => ({
  fetchSlackThreadAttachmentMessages: vi.fn(),
  replyToSlackThreadAttachment: vi.fn(),
  unlinkSlackThreadAttachment: vi.fn(),
}));

interface MockActorContext {
  set: (key: 'actorCtx', value: ActorCtx) => void;
}

vi.mock('../../src/permissions/org-context-middleware', () => ({
  orgContextMiddleware: async (c: MockActorContext, next: () => Promise<void>) => {
    c.set('actorCtx', {
      orgId: 'org-1',
      actorId: 'actor-1',
      roleId: 'role-1',
      capabilities: ['view', 'contribute'],
    });
    await next();
  },
}));

vi.mock('../../src/services/slack/capture', async (importOriginal) => {
  const actual = await importOriginal<typeof CaptureModule>();
  return { ...actual, ...captureMocks };
});

import { slackThreadAttachmentRoutes } from '../../src/routes/slack-thread-attachment';

const READ_OUT: SlackThreadReadOut = {
  attachmentId: 'att-1',
  title: 'Launch thread',
  channelId: 'C123',
  channelName: 'launch',
  teamId: 'T123',
  threadTs: '1700000000.000100',
  permalink: 'https://slack.example/archives/C123/p1700000000000100',
  authorDisplayName: 'Ada',
  replyCount: 1,
  snippet: 'Let us ship.',
  isSlackConnect: false,
  canReply: true,
  replyBlockedReason: null,
  messages: [],
  hasMore: false,
};

const REPLY_OUT: SlackThreadReplyOut = {
  ok: true,
  attachmentId: 'att-1',
  channelId: 'C123',
  threadTs: '1700000000.000100',
  messageTs: '1700000001.000200',
};

const UNLINK_OUT: SlackThreadUnlinkOut = {
  id: 'att-1',
  unlinked: true,
  archivedAt: '2026-12-29T18:00:00.000Z',
};

function buildSession(userId = 'user-1'): AuthSession {
  return {
    user: { id: userId, email: 'test@example.com', name: 'Test User' },
    session: { id: 'sess-1', userId, expiresAt: new Date(Date.now() + 60_000) },
  } as unknown as AuthSession;
}

function mountApp(session: AuthSession = buildSession()): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('session', session);
    await next();
  });
  app.route('/', slackThreadAttachmentRoutes);
  app.onError(onError);
  return app;
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('slackThreadAttachmentRoutes', () => {
  it('returns 401 when session is missing on GET and POST reply', async () => {
    const app = mountApp(null);
    expect((await app.request('/orgs/org-1/attachments/att-1/slack-thread')).status).toBe(401);
    expect(
      (
        await app.request(
          '/orgs/org-1/attachments/att-1/slack-thread/reply',
          jsonRequest('POST', { text: 'hello' }),
        )
      ).status,
    ).toBe(401);
  });

  it('fetches thread messages without and with limit query param', async () => {
    captureMocks.fetchSlackThreadAttachmentMessages.mockResolvedValue(READ_OUT);
    const app = mountApp();

    const defaultRes = await app.request('/orgs/org-1/attachments/att-1/slack-thread');
    expect(defaultRes.status).toBe(200);
    expect(captureMocks.fetchSlackThreadAttachmentMessages).toHaveBeenLastCalledWith({
      orgId: 'org-1',
      actorId: 'actor-1',
      userId: 'user-1',
      attachmentId: 'att-1',
    });

    const limitedRes = await app.request('/orgs/org-1/attachments/att-1/slack-thread?limit=25');
    expect(limitedRes.status).toBe(200);
    expect(captureMocks.fetchSlackThreadAttachmentMessages).toHaveBeenLastCalledWith({
      orgId: 'org-1',
      actorId: 'actor-1',
      userId: 'user-1',
      attachmentId: 'att-1',
      limit: 25,
    });
  });

  it('posts a reply and unlinks an attachment', async () => {
    captureMocks.replyToSlackThreadAttachment.mockResolvedValue(REPLY_OUT);
    captureMocks.unlinkSlackThreadAttachment.mockResolvedValue(UNLINK_OUT);
    const app = mountApp();

    const replyRes = await app.request(
      '/orgs/org-1/attachments/att-1/slack-thread/reply',
      jsonRequest('POST', { text: 'On it.' }),
    );
    expect(replyRes.status).toBe(200);
    expect(await replyRes.json()).toEqual(REPLY_OUT);
    expect(captureMocks.replyToSlackThreadAttachment).toHaveBeenCalledWith({
      orgId: 'org-1',
      actorId: 'actor-1',
      userId: 'user-1',
      attachmentId: 'att-1',
      text: 'On it.',
    });

    const unlinkRes = await app.request('/orgs/org-1/attachments/att-1/slack-thread', {
      method: 'DELETE',
    });
    expect(unlinkRes.status).toBe(200);
    expect(await unlinkRes.json()).toEqual(UNLINK_OUT);
    expect(captureMocks.unlinkSlackThreadAttachment).toHaveBeenCalledWith({
      orgId: 'org-1',
      actorId: 'actor-1',
      attachmentId: 'att-1',
    });
  });
});
