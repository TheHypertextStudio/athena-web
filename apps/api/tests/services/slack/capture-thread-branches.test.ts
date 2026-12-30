/**
 * `@docket/api` — Branch coverage tests for `capture-thread.ts`.
 */
import type { Database } from '@docket/db';
import { MockSlackClient, SlackApiError } from '@docket/integrations';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  authorizeResourceSubject: vi.fn(),
  recordTaskChanges: vi.fn(),
}));

vi.mock('../../../src/content/resource-subject', () => ({
  authorizeResourceSubject: mocks.authorizeResourceSubject,
}));
vi.mock('../../../src/lib/task-audit', () => ({
  recordTaskChanges: mocks.recordTaskChanges,
}));

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

import {
  ApiError,
  CapabilityError,
  NotFoundError,
  RateLimitedError,
  ValidationError,
} from '../../../src/error';
import { sealCredential } from '../../../src/lib/credentials';
vi.mock('../../../src/lib/slack-entitlements', () => ({
  assertSlackFeatureAllowed: vi.fn().mockResolvedValue(undefined),
}));
import {
  fetchSlackThreadAttachmentMessages,
  replyToSlackThreadAttachment,
  unlinkSlackThreadAttachment,
} from '../../../src/services/slack/capture';

type FakeRow = Record<string, unknown>;

interface ThreadStore {
  tables: Record<string, FakeRow[]>;
}

function makeEmptyStore(): ThreadStore {
  return {
    tables: {
      task: [],
      attachment: [],
      account: [],
      integration: [],
    },
  };
}

function tableName(table: unknown): string {
  const sym = Object.getOwnPropertySymbols(table as object).find((s) =>
    s.toString().includes('Name'),
  );
  return sym ? String((table as Record<symbol, unknown>)[sym]) : '';
}

function createThreadDb(store: ThreadStore): Database {
  const rowsFor = (name: string): FakeRow[] => (store.tables[name] ??= []);
  const fake = {
    select: () => ({
      from: (tbl: unknown) => {
        const rows = [...rowsFor(tableName(tbl))];
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: (n: number) => Promise.resolve(rows.slice(0, n)),
          then: <T>(resolve: (val: FakeRow[]) => T): T => resolve(rows),
        };
        return chain;
      },
    }),
    update: (tbl: unknown) => ({
      set: (patch: FakeRow) => ({
        where: () => {
          for (const row of rowsFor(tableName(tbl))) Object.assign(row, patch);
          return Promise.resolve([]);
        },
      }),
    }),
  };
  return fake as unknown as Database;
}

function seedThread(
  overrides: Partial<FakeRow> = {},
  metaOverrides: Partial<FakeRow> = {},
): ThreadStore {
  const store = makeEmptyStore();
  store.tables['task']?.push({ id: 'task_1', organizationId: 'org_1', title: 'Host Task' });
  store.tables['attachment']?.push({
    id: 'att_1',
    organizationId: 'org_1',
    subjectType: 'task',
    subjectId: 'task_1',
    kind: 'slack_thread',
    title: '#q1-launch thread',
    url: 'https://slack.example/archives/C456/p1700000100000200',
    sourceIntegrationId: 'int_slack_1',
    externalId: 'T123:C456:1700000000.000100',
    archivedAt: null,
    metadata: {
      teamId: 'T123',
      channelId: 'C456',
      channelName: 'q1-launch',
      threadTs: '1700000000.000100',
      sourceMessageTs: '1700000100.000200',
      permalink: 'https://slack.example/archives/C456/p1700000100000200',
      authorSlackUserId: 'U_PRIYA',
      authorDisplayName: 'Priya Patel',
      replyCount: 1,
      snippet: 'Ship the landing page copy',
      isSlackConnect: false,
      linkedAt: '2026-12-29T00:00:00.000Z',
      idempotencyKey: 'int_slack_1:T123:C456:1700000100.000200',
      ...metaOverrides,
    },
    ...overrides,
  });
  return store;
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.authorizeResourceSubject.mockResolvedValue(undefined);
  mocks.recordTaskChanges.mockResolvedValue(undefined);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('capture-thread branches', () => {
  it('rejects missing attachments and corrupted metadata', async () => {
    await expect(
      fetchSlackThreadAttachmentMessages({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'missing',
        database: createThreadDb(makeEmptyStore()),
      }),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      fetchSlackThreadAttachmentMessages({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        slackClient: new MockSlackClient(),
        database: createThreadDb(seedThread({ metadata: { broken: true } })),
      }),
    ).rejects.toBeInstanceOf(ApiError);
  });

  it('resolves user token, org bot token fallback, and missing token error', async () => {
    await expect(
      fetchSlackThreadAttachmentMessages({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        database: createThreadDb(seedThread()),
      }),
    ).rejects.toMatchObject({ status: 403 });

    const userTokenStore = seedThread();
    userTokenStore.tables['account']?.push({
      userId: 'user_1',
      providerId: 'slack',
      accountId: 'U_PRIYA',
      accessToken: sealCredential('xoxp-user-token'),
    });
    vi.stubGlobal(
      'fetch',
      vi.fn().mockImplementation(() =>
        Promise.resolve(
          new Response(JSON.stringify({ ok: true, messages: [], has_more: true }), {
            status: 200,
            headers: { 'content-type': 'application/json' },
          }),
        ),
      ),
    );
    const readWithUser = await fetchSlackThreadAttachmentMessages({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      limit: 10,
      database: createThreadDb(userTokenStore),
    });
    expect(readWithUser.hasMore).toBe(true);
    expect(readWithUser.canReply).toBe(true);

    const botTokenStore = seedThread();
    botTokenStore.tables['integration']?.push({
      id: 'int_slack_1',
      organizationId: 'org_1',
      connection: {},
    });
    botTokenStore.tables['account']?.push({
      userId: 'user_1',
      providerId: 'slack',
      accountId: 'bot:T123',
      accessToken: sealCredential('xoxb-bot-token'),
    });
    const readWithBot = await fetchSlackThreadAttachmentMessages({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      database: createThreadDb(botTokenStore),
    });
    expect(readWithBot.canReply).toBe(true);

    const botMissingStore = seedThread();
    botMissingStore.tables['integration']?.push({
      id: 'int_slack_1',
      organizationId: 'org_1',
      connection: {},
    });
    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Hello',
        database: createThreadDb(botMissingStore),
      }),
    ).rejects.toBeInstanceOf(CapabilityError);

    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Hello',
        database: createThreadDb(seedThread({ sourceIntegrationId: null })),
      }),
    ).rejects.toBeInstanceOf(CapabilityError);
  });

  it('handles author variants, contribute denial, reply eligibility reasons, and non-CapabilityError rethrow', async () => {
    const slackClient = new MockSlackClient({
      threadReplies: {
        'C456:1700000000.000100': [
          { ts: '1700000000.000100', user: 'U_PRIYA', text: 'Original' },
          { ts: '1700000100.000100', botId: 'B_BOT', text: 'Bot note' },
          { ts: '1700000200.000100', text: 'No author' },
        ],
      },
    });
    mocks.authorizeResourceSubject.mockImplementation((_ctx: unknown, capability: string) =>
      capability === 'contribute'
        ? Promise.reject(new CapabilityError('denied'))
        : Promise.resolve(),
    );
    const readNoContribute = await fetchSlackThreadAttachmentMessages({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      slackClient,
      database: createThreadDb(seedThread()),
    });
    expect(readNoContribute.canReply).toBe(false);
    expect(readNoContribute.replyBlockedReason).toContain('permission');
    expect(readNoContribute.messages[0]?.authorName).toBe('Priya Patel');
    expect(readNoContribute.messages[1]?.isBot).toBe(true);
    expect(readNoContribute.messages[1]?.authorName).toBe('Slack user B_BOT');
    expect(readNoContribute.messages[2]?.authorName).toBe('Unknown sender');

    mocks.authorizeResourceSubject.mockResolvedValue(undefined);
    const readConnect = await fetchSlackThreadAttachmentMessages({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      slackClient,
      database: createThreadDb(seedThread({}, { isSlackConnect: true })),
    });
    expect(readConnect.canReply).toBe(false);
    expect(readConnect.replyBlockedReason).toContain('Slack Connect');

    const readNoPosting = await fetchSlackThreadAttachmentMessages({
      orgId: 'org_1',
      actorId: 'act_priya',
      userId: 'user_1',
      attachmentId: 'att_1',
      slackClient,
      hasPostingAuthority: false,
      database: createThreadDb(seedThread()),
    });
    expect(readNoPosting.canReply).toBe(false);
    expect(readNoPosting.replyBlockedReason).toContain('posting access');

    const unexpected = new Error('authz backend down');
    mocks.authorizeResourceSubject.mockImplementation((_ctx: unknown, capability: string) =>
      capability === 'contribute' ? Promise.reject(unexpected) : Promise.resolve(),
    );
    await expect(
      fetchSlackThreadAttachmentMessages({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        slackClient,
        database: createThreadDb(seedThread()),
      }),
    ).rejects.toBe(unexpected);
  });

  it('maps rate limit and unknown errors, rejects blank replies and override Slack Connect, and unlinks non-task/missing-task attachments', async () => {
    const database = createThreadDb(seedThread());
    const slackClient = new MockSlackClient();

    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Reply',
        isSlackConnect: true,
        slackClient,
        database,
      }),
    ).rejects.toBeInstanceOf(CapabilityError);

    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: '   ',
        slackClient,
        database,
      }),
    ).rejects.toBeInstanceOf(ValidationError);

    const limitedClient = new MockSlackClient();
    limitedClient.chatPostMessage = vi
      .fn()
      .mockRejectedValue(new SlackApiError('chat.postMessage', 'ratelimited', 200));
    await expect(
      replyToSlackThreadAttachment({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        text: 'Try',
        slackClient: limitedClient,
        database,
      }),
    ).rejects.toBeInstanceOf(RateLimitedError);

    const boom = new Error('network down');
    const boomClient = new MockSlackClient();
    boomClient.conversationsReplies = vi.fn().mockRejectedValue(boom);
    await expect(
      fetchSlackThreadAttachmentMessages({
        orgId: 'org_1',
        actorId: 'act_priya',
        userId: 'user_1',
        attachmentId: 'att_1',
        slackClient: boomClient,
        database,
      }),
    ).rejects.toBe(boom);

    const missingTaskStore = seedThread();
    missingTaskStore.tables['task'] = [];
    expect(
      (
        await unlinkSlackThreadAttachment({
          orgId: 'org_1',
          actorId: 'act_priya',
          attachmentId: 'att_1',
          database: createThreadDb(missingTaskStore),
        })
      ).unlinked,
    ).toBe(true);
    expect(mocks.recordTaskChanges).not.toHaveBeenCalled();

    const projectStore = seedThread({ subjectType: 'project', subjectId: 'proj_q1' });
    expect(
      (
        await unlinkSlackThreadAttachment({
          orgId: 'org_1',
          actorId: 'act_priya',
          attachmentId: 'att_1',
          database: createThreadDb(projectStore),
        })
      ).unlinked,
    ).toBe(true);
    expect(mocks.recordTaskChanges).not.toHaveBeenCalled();
  });
});
