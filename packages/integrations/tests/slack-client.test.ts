import { describe, expect, it, vi } from 'vitest';

import {
  MockSlackClient,
  RealSlackClient,
  SLACK_API_BASE,
  SlackApiError,
  type HomeView,
  type ModalView,
} from '../src/slack-client';

function jsonResponse(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json', ...headers },
  });
}

function sampleModal(text = 'Confirm'): ModalView {
  return {
    type: 'modal',
    title: { type: 'plain_text', text },
    blocks: [],
  };
}

function sampleHome(): HomeView {
  return {
    type: 'home',
    blocks: [],
  };
}

describe('RealSlackClient', () => {
  it('posts, updates, posts ephemeral messages, and adds reactions with bearer auth', async () => {
    const requests: {
      url: string;
      method: string;
      auth: string | null;
      params: URLSearchParams;
    }[] = [];
    const http = vi.fn(async (input: string, init?: RequestInit) => {
      const headers = new Headers(init?.headers);
      requests.push({
        url: input,
        method: init?.method ?? 'GET',
        auth: headers.get('authorization'),
        params: new URLSearchParams(typeof init?.body === 'string' ? init.body : ''),
      });
      if (input.endsWith('/chat.postMessage')) {
        return jsonResponse({ ok: true, channel: 'C1', ts: '1700000000.000100' });
      }
      if (input.endsWith('/chat.update')) {
        return jsonResponse({ ok: true, channel: 'C1', ts: '1700000000.000100' });
      }
      if (input.endsWith('/chat.postEphemeral')) {
        return jsonResponse({ ok: true, message_ts: '1700000000.000200' });
      }
      return jsonResponse({ ok: true });
    });

    const client = new RealSlackClient({ token: 'xoxb-test', http });

    const posted = await client.chatPostMessage({
      channel: 'C1',
      text: 'DKT-142 created',
      threadTs: '1699999999.000050',
      replyBroadcast: true,
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Card' } }],
    });
    expect(posted).toEqual({ ok: true, channel: 'C1', ts: '1700000000.000100' });

    const updated = await client.chatUpdate({
      channel: 'C1',
      ts: '1700000000.000100',
      text: 'DKT-142 done',
    });
    expect(updated).toEqual({ ok: true, channel: 'C1', ts: '1700000000.000100' });

    const ephemeral = await client.chatPostEphemeral({
      channel: 'C1',
      user: 'U1',
      text: 'Private note',
      threadTs: '1699999999.000050',
    });
    expect(ephemeral).toEqual({ ok: true, messageTs: '1700000000.000200' });

    await expect(
      client.reactionsAdd({
        channel: 'C1',
        timestamp: '1699999999.000050',
        name: 'white_check_mark',
      }),
    ).resolves.toEqual({ ok: true });

    expect(requests.map((r) => r.url)).toEqual([
      `${SLACK_API_BASE}/chat.postMessage`,
      `${SLACK_API_BASE}/chat.update`,
      `${SLACK_API_BASE}/chat.postEphemeral`,
      `${SLACK_API_BASE}/reactions.add`,
    ]);
    expect(requests.every((r) => r.method === 'POST')).toBe(true);
    expect(requests.every((r) => r.auth === 'Bearer xoxb-test')).toBe(true);
    expect(requests[0]?.params.get('channel')).toBe('C1');
    expect(requests[0]?.params.get('text')).toBe('DKT-142 created');
    expect(requests[0]?.params.get('thread_ts')).toBe('1699999999.000050');
    expect(requests[0]?.params.get('reply_broadcast')).toBe('true');
    expect(JSON.parse(requests[0]?.params.get('blocks') ?? '[]')).toEqual([
      { type: 'section', text: { type: 'mrkdwn', text: 'Card' } },
    ]);
  });

  it('calls views, unfurl, presence, dnd, replies, canvases, and authorizations endpoints', async () => {
    const http = vi.fn(async (input: string) => {
      if (input.endsWith('/views.open'))
        return jsonResponse({ ok: true, view: { id: 'V1', type: 'modal' } });
      if (input.endsWith('/views.publish'))
        return jsonResponse({ ok: true, view: { id: 'V2', type: 'home' } });
      if (input.endsWith('/dnd.setSnooze'))
        return jsonResponse({ ok: true, snooze_enabled: true, snooze_remaining: 1800 });
      if (input.endsWith('/conversations.replies')) {
        return jsonResponse({
          ok: true,
          messages: [{ ts: '1.1', thread_ts: '1.0', user: 'U1', text: 'hello' }],
          has_more: true,
          response_metadata: { next_cursor: 'cursor_2' },
        });
      }
      if (input.endsWith('/canvases.create'))
        return jsonResponse({ ok: true, canvas_id: 'F_CANVAS_1' });
      if (input.endsWith('/apps.event.authorizations.list')) {
        return jsonResponse({
          ok: true,
          authorizations: [
            {
              enterprise_id: null,
              team_id: 'T1',
              user_id: 'U1',
              is_bot: false,
              is_enterprise_install: false,
            },
          ],
          response_metadata: { next_cursor: 'auth_next' },
        });
      }
      return jsonResponse({ ok: true });
    });

    const client = new RealSlackClient({ token: 'xoxp-test', http });
    await expect(client.viewsOpen({ triggerId: 'trg_1', view: sampleModal() })).resolves.toEqual({
      ok: true,
      view: { id: 'V1', type: 'modal' },
    });
    await expect(client.viewsPublish({ userId: 'U1', view: sampleHome() })).resolves.toEqual({
      ok: true,
      view: { id: 'V2', type: 'home' },
    });
    await expect(
      client.chatUnfurl({
        channel: 'C1',
        ts: '1.1',
        unfurls: { 'https://app.docket.test/t/1': { text: 'DKT-1' } },
        userAuthRequired: true,
        userAuthMessage: 'Sign in to preview.',
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.usersProfileSet({
        profile: {
          statusText: 'Focusing',
          statusEmoji: ':headphones:',
          statusExpiration: 1700003600,
        },
      }),
    ).resolves.toEqual({ ok: true });
    await expect(client.dndSetSnooze({ numMinutes: 30 })).resolves.toEqual({
      ok: true,
      snoozeEnabled: true,
      snoozeRemaining: 1800,
    });
    await expect(client.dndEndSnooze()).resolves.toEqual({ ok: true });
    await expect(
      client.conversationsReplies({ channel: 'C1', ts: '1.0', limit: 20 }),
    ).resolves.toEqual({
      ok: true,
      messages: [{ ts: '1.1', threadTs: '1.0', user: 'U1', text: 'hello' }],
      hasMore: true,
      responseMetadata: { nextCursor: 'cursor_2' },
    });
    await expect(
      client.canvasesCreate({
        title: 'Launch Status',
        documentContent: { type: 'markdown', markdown: '# Launch' },
      }),
    ).resolves.toEqual({ ok: true, canvasId: 'F_CANVAS_1' });
    await expect(
      client.canvasesEdit({
        canvasId: 'F_CANVAS_1',
        changes: [
          {
            operation: 'replace',
            sectionId: 'sec_1',
            documentContent: { type: 'markdown', markdown: 'Updated' },
          },
        ],
      }),
    ).resolves.toEqual({ ok: true });
    await expect(client.appsEventAuthorizationsList({ eventContext: 'ctx_1' })).resolves.toEqual({
      ok: true,
      authorizations: [
        {
          enterpriseId: null,
          teamId: 'T1',
          userId: 'U1',
          isBot: false,
          isEnterpriseInstall: false,
        },
      ],
      responseMetadata: { nextCursor: 'auth_next' },
    });
  });

  it('maps WebAPI errors into SlackApiError with zero-leak application-owned messages', async () => {
    const rateLimited = new RealSlackClient({
      token: 'xoxb-test',
      http: vi.fn(async () =>
        jsonResponse({ ok: false, error: 'ratelimited' }, 429, { 'retry-after': '12' }),
      ),
    });
    const caught = await rateLimited
      .chatPostMessage({ channel: 'C1', text: 'hi' })
      .catch((err: unknown) => err);
    expect(caught).toBeInstanceOf(SlackApiError);
    expect(caught).toMatchObject({
      code: 'ratelimited',
      httpStatus: 429,
      retryAfterSeconds: 12,
      message: 'Slack API request failed for chat.postMessage.',
    });

    const cases: readonly {
      http: () => Promise<Response>;
      expectedCode: string;
      expectedStatus: number;
      expectedRetryAfter: number | null;
    }[] = [
      {
        http: async () => jsonResponse({ ok: false, error: 'bad_gateway' }, 502),
        expectedCode: 'bad_gateway',
        expectedStatus: 502,
        expectedRetryAfter: null,
      },
      {
        http: async () =>
          new Response('not-json', { status: 500, headers: { 'retry-after': 'abc' } }),
        expectedCode: 'http_500',
        expectedStatus: 500,
        expectedRetryAfter: null,
      },
      {
        http: async () =>
          jsonResponse({ ok: false, error: 'channel_not_found' }, 200, { 'retry-after': '0' }),
        expectedCode: 'channel_not_found',
        expectedStatus: 200,
        expectedRetryAfter: 0,
      },
      {
        http: async () => jsonResponse({ ok: false }, 200),
        expectedCode: 'platform_error',
        expectedStatus: 200,
        expectedRetryAfter: null,
      },
      {
        http: async () => jsonResponse({ ok: true }, 200),
        expectedCode: 'missing_ts',
        expectedStatus: 200,
        expectedRetryAfter: null,
      },
      {
        http: async () => {
          throw new Error('network down');
        },
        expectedCode: 'request_error',
        expectedStatus: 0,
        expectedRetryAfter: null,
      },
    ];

    for (const testCase of cases) {
      const client = new RealSlackClient({
        token: 'xoxb-test',
        apiBase: 'https://slack.example/api/',
        http: vi.fn(testCase.http),
      });
      await expect(client.chatPostMessage({ channel: 'C1', text: 'hi' })).rejects.toMatchObject({
        code: testCase.expectedCode,
        httpStatus: testCase.expectedStatus,
        retryAfterSeconds: testCase.expectedRetryAfter,
        message: 'Slack API request failed for chat.postMessage.',
      });
    }

    const emptyClient = new RealSlackClient({
      token: 'xoxb-test',
      http: vi.fn(async () => jsonResponse({ ok: true })),
    });
    await expect(
      emptyClient.viewsOpen({ triggerId: 'trg', view: sampleModal() }),
    ).rejects.toMatchObject({ code: 'missing_view_id' });
    await expect(
      emptyClient.viewsPublish({ userId: 'U1', view: sampleHome() }),
    ).rejects.toMatchObject({ code: 'missing_view_id' });
    await expect(emptyClient.canvasesCreate({})).rejects.toMatchObject({
      code: 'missing_canvas_id',
    });
  });

  it('covers minimal optional fields, response fallbacks, and malformed list entries', async () => {
    const http = vi.fn(async (input: string) => {
      if (input.endsWith('/views.open')) {
        return jsonResponse({ ok: true, view: { id: 'V_FALLBACK' } });
      }
      if (input.endsWith('/chat.postMessage')) {
        return jsonResponse({ ok: true, ts: '1700000000.000999' });
      }
      if (input.endsWith('/dnd.setSnooze')) {
        return jsonResponse({ ok: true, snooze_enabled: false, snooze_remaining: 'unknown' });
      }
      if (input.endsWith('/conversations.replies')) {
        return jsonResponse({
          ok: true,
          messages: [null, { text: 'no-ts' }, { ts: '2.1', bot_id: 'B1' }],
          has_more: false,
        });
      }
      if (input.endsWith('/apps.event.authorizations.list')) {
        return jsonResponse({
          ok: true,
          authorizations: [
            null,
            'bad',
            { team_id: 'T1', is_bot: true, is_enterprise_install: true },
          ],
        });
      }
      return jsonResponse({ ok: true });
    });

    const client = new RealSlackClient({ token: 'xoxb-test', http });

    await expect(
      client.chatPostMessage({
        channel: 'C_MIN',
        text: 'minimal',
        unfurlLinks: false,
        unfurlMedia: false,
        replyBroadcast: false,
      }),
    ).resolves.toEqual({ ok: true, channel: 'C_MIN', ts: '1700000000.000999' });
    await expect(
      client.chatUpdate({ channel: 'C_MIN', ts: '1.0', text: 'edit', blocks: [] }),
    ).resolves.toEqual({ ok: true, channel: 'C_MIN', ts: '1.0' });
    await expect(
      client.chatPostEphemeral({ channel: 'C_MIN', user: 'U1', text: 'note', blocks: [] }),
    ).resolves.toEqual({ ok: true, messageTs: '' });
    await expect(client.viewsOpen({ triggerId: 'trg', view: sampleModal() })).resolves.toEqual({
      ok: true,
      view: { id: 'V_FALLBACK', type: 'modal' },
    });
    await expect(client.chatUnfurl({ channel: 'C_MIN', ts: '1.0', unfurls: {} })).resolves.toEqual({
      ok: true,
    });
    await expect(
      client.usersProfileSet({
        user: 'U1',
        profile: { statusText: 'Away', statusEmoji: ':zzz:', statusExpiration: 0 },
      }),
    ).resolves.toEqual({ ok: true });
    await expect(client.dndSetSnooze({ numMinutes: 10 })).resolves.toEqual({
      ok: true,
      snoozeEnabled: false,
      snoozeRemaining: 0,
    });
    await expect(
      client.conversationsReplies({ channel: 'C_MIN', ts: '1.0', cursor: 'cur_1' }),
    ).resolves.toEqual({
      ok: true,
      messages: [{ ts: '2.1', text: '', botId: 'B1' }],
      hasMore: false,
    });
    await expect(
      client.canvasesEdit({
        canvasId: 'F1',
        changes: [
          { operation: 'delete', sectionId: 'sec_1' },
          {
            operation: 'insert_after',
            sectionId: 'sec_2',
            documentContent: { type: 'markdown', markdown: 'hi' },
          },
          { operation: 'insert_at_start', documentContent: { type: 'markdown', markdown: 'top' } },
        ],
      }),
    ).resolves.toEqual({ ok: true });
    await expect(client.canvasesEdit({ canvasId: 'F1', changes: [] })).resolves.toEqual({
      ok: true,
    });
    await expect(
      client.appsEventAuthorizationsList({ eventContext: 'ctx_2', cursor: 'c2', limit: 50 }),
    ).resolves.toEqual({
      ok: true,
      authorizations: [
        {
          enterpriseId: null,
          teamId: 'T1',
          userId: null,
          isBot: true,
          isEnterpriseInstall: true,
        },
      ],
    });
  });
});

describe('MockSlackClient', () => {
  it('records calls and returns seeded replies and authorizations', async () => {
    const mock = new MockSlackClient({
      threadReplies: { 'C1:1.0': [{ ts: '1.1', user: 'U2', text: 'seeded reply' }] },
      eventAuthorizations: {
        ctx_1: [
          {
            enterpriseId: null,
            teamId: 'T1',
            userId: 'U2',
            isBot: false,
            isEnterpriseInstall: false,
          },
        ],
      },
    });
    const msg = await mock.chatPostMessage({ channel: 'C1', text: 'hello' });
    await mock.chatUpdate({ channel: 'C1', ts: msg.ts, text: 'updated' });
    await mock.chatPostEphemeral({ channel: 'C1', user: 'U2', text: 'shh' });
    await mock.reactionsAdd({ channel: 'C1', timestamp: msg.ts, name: 'eyes' });
    expect((await mock.viewsOpen({ triggerId: 'trg', view: sampleModal() })).view.type).toBe(
      'modal',
    );
    expect((await mock.viewsPublish({ userId: 'U2', view: sampleHome() })).view.type).toBe('home');
    await mock.chatUnfurl({ channel: 'C1', ts: msg.ts, unfurls: {} });
    await mock.usersProfileSet({
      profile: { statusText: 'Focusing', statusEmoji: ':zap:', statusExpiration: 100 },
    });
    await mock.dndSetSnooze({ numMinutes: 15 });
    await mock.dndEndSnooze();
    expect((await mock.conversationsReplies({ channel: 'C1', ts: '1.0' })).messages).toHaveLength(
      1,
    );
    const canvas = await mock.canvasesCreate({ title: 'Test' });
    await mock.canvasesEdit({
      canvasId: canvas.canvasId,
      changes: [
        { operation: 'insert_at_end', documentContent: { type: 'markdown', markdown: 'x' } },
      ],
    });
    expect(
      (await mock.appsEventAuthorizationsList({ eventContext: 'ctx_1' })).authorizations,
    ).toHaveLength(1);
    await mock.agentsSessionsSetStatus({ channelId: 'D1', threadTs: '1.0', status: 'processing' });
    await mock.assistantThreadsSetSuggestedPrompts({
      channelId: 'D1',
      threadTs: '1.0',
      prompts: [{ title: 'Check Today', message: 'Show Today.' }],
    });
    await mock.agentsSessionsRename({ channelId: 'D1', threadTs: '1.0', title: 'Athena' });
    await mock.functionsCompleteSuccess({ functionExecutionId: 'Fn01', outputs: { ok: true } });
    await mock.functionsCompleteError({ functionExecutionId: 'Fn02', error: 'Boom' });
    const stream = await mock.chatStartStream({
      channel: 'D1',
      threadTs: '1.0',
      markdownText: 'Hi',
    });
    await mock.chatAppendStream({ channel: stream.channel, ts: stream.ts, markdownText: '!' });
    await mock.chatStopStream({ channel: stream.channel, ts: stream.ts, blocks: [] });
    expect(mock.calls).toHaveLength(22);
  });
});
