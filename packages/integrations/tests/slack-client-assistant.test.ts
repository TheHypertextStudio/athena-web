import { describe, expect, it, vi } from 'vitest';

import { exchangeSlackOAuthCode, RealSlackClient } from '../src/slack-client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('RealSlackClient agent sessions, functions, streaming, and OAuth v2 exchange', () => {
  it('calls agents.sessions, assistant prompts, functions, streaming, and oauth.v2.access via WebClient', async () => {
    const http = vi.fn(async (input: string) => {
      if (input.endsWith('/chat.startStream')) {
        return jsonResponse({ ok: true, channel: 'D1', ts: '1700000001.000300' });
      }
      if (input.endsWith('/oauth.v2.access')) {
        return jsonResponse({ ok: true, access_token: 'xoxb-oauth', team: { id: 'T1' } });
      }
      return jsonResponse({ ok: true });
    });
    const client = new RealSlackClient({ token: 'xoxb-test', http });
    await expect(
      client.agentsSessionsSetStatus({
        channelId: 'D1',
        threadTs: '1.0',
        status: 'processing',
        title: 'Athena',
        initiatorUserId: 'U1',
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.assistantThreadsSetSuggestedPrompts({
        channelId: 'D1',
        threadTs: '1.0',
        title: 'Next',
        prompts: [{ title: 'Today', message: 'Show Today' }],
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.agentsSessionsRename({ channelId: 'D1', threadTs: '1.0', title: 'Athena' }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.functionsCompleteSuccess({
        functionExecutionId: 'Fn01',
        outputs: { ok: true, taskId: 't1' },
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.functionsCompleteError({
        functionExecutionId: 'Fn02',
        error: 'Failed to run step.',
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.chatStartStream({ channel: 'D1', threadTs: '1.0', markdownText: 'Part 1' }),
    ).resolves.toEqual({ ok: true, channel: 'D1', ts: '1700000001.000300' });
    await expect(
      client.chatAppendStream({ channel: 'D1', ts: '1700000001.000300', markdownText: 'Part 2' }),
    ).resolves.toEqual({ ok: true });
    await expect(
      client.chatStopStream({
        channel: 'D1',
        ts: '1700000001.000300',
        markdownText: 'Done',
        blocks: [],
      }),
    ).resolves.toEqual({ ok: true });
    await expect(
      exchangeSlackOAuthCode({
        clientId: 'cid',
        clientSecret: 'csec',
        code: 'code123',
        redirectUri: 'https://api.docket.test/callback',
        http,
      }),
    ).resolves.toMatchObject({ ok: true, access_token: 'xoxb-oauth', team: { id: 'T1' } });
    const urls = http.mock.calls.map(([url]) => url);
    expect(urls.some((url) => url.endsWith('/agents.sessions.setStatus'))).toBe(true);
    expect(urls.some((url) => url.endsWith('/agents.sessions.rename'))).toBe(true);
    expect(urls.some((url) => url.endsWith('/functions.completeSuccess'))).toBe(true);
    expect(urls.some((url) => url.endsWith('/functions.completeError'))).toBe(true);
  });
});
