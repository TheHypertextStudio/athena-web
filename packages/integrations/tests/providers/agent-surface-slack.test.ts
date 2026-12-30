import { describe, expect, it, vi } from 'vitest';

import { agentSurfaceFor } from '../../src/agent-surface-registry';
import { isSlackAuthError, isSlackRateLimitError, SlackApiError } from '../../src/slack-client';

describe('Slack external-agent Phase 4 adapter behavior', () => {
  it('accepts appActorId and falls back to botUserId in nativeContext', () => {
    expect(() => agentSurfaceFor('slack').nativeContext({})).toThrow(/botUserId/);
    expect(agentSurfaceFor('slack').nativeContext({ appActorId: 'U_BOT_1' })).toEqual({
      botUserId: 'U_BOT_1',
    });
    expect(agentSurfaceFor('slack').nativeContext({ botUserId: 'U_BOT_2' })).toEqual({
      botUserId: 'U_BOT_2',
    });
  });

  it('ignores Slack assistant lifecycle events during external-agent normalization', async () => {
    for (const type of ['assistant_thread_started', 'assistant_thread_context_changed'] as const) {
      await expect(
        agentSurfaceFor('slack').normalize(
          {
            deliveryId: `ev_${type}`,
            eventType: 'event_callback',
            payload: {
              type: 'event_callback',
              team_id: 'T1',
              event_id: `ev_${type}`,
              event: { type },
            },
          },
          { botUserId: 'B1' },
        ),
      ).resolves.toEqual([]);
    }
  });

  it('publishes through RealSlackClient and throws SlackApiError on token revocation', async () => {
    const http = vi.fn(
      async () =>
        new Response(JSON.stringify({ ok: false, error: 'token_revoked' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
    );
    const err = await agentSurfaceFor('slack')
      .publish(
        { botToken: 'xoxb-dead', botUserId: 'B1', teamId: 'T1', signingSecret: 'sec', http },
        { id: 'C1:1.0', channelId: 'C1', threadTs: '1.0' },
        { text: 'Hello' },
      )
      .catch((caught: unknown) => caught);
    expect(err).toBeInstanceOf(SlackApiError);
    expect(isSlackAuthError(err)).toBe(true);
  });

  it('classifies Slack auth and rate-limit errors consistently', () => {
    expect(isSlackRateLimitError(new SlackApiError('chat.postMessage', 'ratelimited', 200))).toBe(
      true,
    );
    expect(isSlackRateLimitError(new SlackApiError('chat.postMessage', 'other', 429))).toBe(true);
    expect(isSlackRateLimitError(new SlackApiError('chat.postMessage', 'invalid_auth', 200))).toBe(
      false,
    );
    expect(isSlackRateLimitError(new Error('ratelimited'))).toBe(false);

    expect(isSlackAuthError(new SlackApiError('chat.postMessage', 'token_revoked', 200))).toBe(
      true,
    );
    expect(isSlackAuthError(new SlackApiError('chat.postMessage', 'invalid_auth', 200))).toBe(true);
    expect(isSlackAuthError(new SlackApiError('chat.postMessage', 'other', 401))).toBe(true);
    expect(isSlackAuthError(new SlackApiError('chat.postMessage', 'ratelimited', 429))).toBe(false);
    expect(isSlackAuthError(new Error('invalid_auth'))).toBe(false);
  });
});
