import { describe, expect, it, vi } from 'vitest';

import { exchangeSlackOAuthCode, RealSlackClient } from '../src/slack-client';

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('RealSlackClient assistant, streaming, and OAuth v2 exchange', () => {
  it('calls assistant, streaming, and oauth.v2.access endpoints via WebClient', async () => {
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
      client.assistantThreadsSetStatus({ channelId: 'D1', threadTs: '1.0', status: 'Working…' }),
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
      client.assistantThreadsSetTitle({ channelId: 'D1', threadTs: '1.0', title: 'Athena' }),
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
  });
});
