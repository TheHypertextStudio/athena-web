/**
 * `@docket/api` — Slack connect-flow helpers: signed state round-trip, the local/test mock
 * short-circuit, and the real (non-mock) authorize-URL build + `oauth.v2.access` exchange, which
 * the callback route tests (`integrations-slack.test.ts`) never reach because `APP_MODE=test`
 * always takes the mock branch there.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const env: {
  APP_MODE: 'local' | 'test' | 'production';
  SLACK_CLIENT_ID: string | undefined;
  SLACK_CLIENT_SECRET: string | undefined;
  API_URL: string;
  BETTER_AUTH_SECRET: string;
} = {
  APP_MODE: 'test',
  SLACK_CLIENT_ID: undefined,
  SLACK_CLIENT_SECRET: undefined,
  API_URL: 'https://api.docket.test',
  BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-0123456789',
};

vi.mock('../../src/env', () => ({ env }));

import type * as SlackApp from '../../src/lib/slack-app';
import { assertDefined } from '@docket/test-utils';

let mod!: typeof SlackApp;

beforeEach(async () => {
  vi.resetModules();
  env.APP_MODE = 'test';
  env.SLACK_CLIENT_ID = undefined;
  env.SLACK_CLIENT_SECRET = undefined;
  mod = await import('../../src/lib/slack-app');
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('signed connect state', () => {
  const STATE = { integrationId: 'intg_1', orgId: 'org_1', userId: 'user_1' };
  const NOW = 1_750_000_000_000;

  it('round-trips a valid, unexpired state', () => {
    const token = mod.signSlackConnectState(STATE, NOW);
    expect(mod.verifySlackConnectState(token, NOW + 1000)).toEqual(STATE);
  });

  it('rejects an expired state', () => {
    const token = mod.signSlackConnectState(STATE, NOW);
    expect(mod.verifySlackConnectState(token, NOW + 11 * 60_000)).toBeNull();
  });

  it('rejects a malformed token', () => {
    expect(mod.verifySlackConnectState('garbage', NOW)).toBeNull();
  });

  it('rejects a well-signed payload whose fields are not all strings', async () => {
    // The shared envelope (signConnectState) will happily sign whatever JSON-serializable shape
    // it is given; the field-type check is slack-app's own guard, so it has to be exercised with
    // a payload the envelope accepts but slack-app's narrower type does not.
    const { signConnectState } = await import('../../src/lib/oauth-state');
    const forged = signConnectState(
      { integrationId: 'intg_1', orgId: 'org_1', userId: 42 as unknown as string },
      NOW,
    );
    expect(mod.verifySlackConnectState(forged, NOW + 1000)).toBeNull();
  });

  it('rejects a state payload with an unrecognized or non-string tier', async () => {
    const { signConnectState } = await import('../../src/lib/oauth-state');
    const badTier = signConnectState(
      { integrationId: 'intg_1', orgId: 'org_1', userId: 'user_1', tier: 'admin' },
      NOW,
    );
    expect(mod.verifySlackConnectState(badTier, NOW + 1000)).toBeNull();
    const numericTier = signConnectState(
      { integrationId: 'intg_1', orgId: 'org_1', userId: 'user_1', tier: 7 as unknown as string },
      NOW,
    );
    expect(mod.verifySlackConnectState(numericTier, NOW + 1000)).toBeNull();
  });

  it('round-trips a valid state carrying a consent tier', () => {
    const tiered = { ...STATE, tier: 'bot' as const };
    const token = mod.signSlackConnectState(tiered, NOW);
    expect(mod.verifySlackConnectState(token, NOW + 1000)).toEqual(tiered);
  });
});

describe('slackConfigured', () => {
  it('is false when the client id/secret are unset', () => {
    env.SLACK_CLIENT_ID = undefined;
    env.SLACK_CLIENT_SECRET = undefined;
    expect(mod.slackConfigured()).toBe(false);
  });

  it('is false for placeholder-shaped values', () => {
    env.SLACK_CLIENT_ID = 'your-slack-client-id';
    env.SLACK_CLIENT_SECRET = 'changeme';
    expect(mod.slackConfigured()).toBe(false);
  });

  it('is true once both are set to real-shaped values', () => {
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    expect(mod.slackConfigured()).toBe(true);
  });
});

describe('slackRedirectUri', () => {
  it('is the internal callback under API_URL', () => {
    expect(mod.slackRedirectUri()).toBe(
      'https://api.docket.test/internal/integrations/slack/callback',
    );
  });
});

describe('buildSlackAuthorizeUrl', () => {
  it('short-circuits to the callback with code=mock in local/test mode', () => {
    env.APP_MODE = 'local';
    const url = mod.buildSlackAuthorizeUrl('signed-state');
    expect(url).toBe(
      'https://api.docket.test/internal/integrations/slack/callback?code=mock&state=signed-state',
    );
  });

  it('returns null outside mock mode when the Slack app is not configured', () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = undefined;
    env.SLACK_CLIENT_SECRET = undefined;
    expect(mod.buildSlackAuthorizeUrl('signed-state')).toBeNull();
  });

  it('builds the real slack.com authorize URL with user_scope and state', () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    const url = mod.buildSlackAuthorizeUrl('signed-state');
    expect(url).not.toBeNull();
    const parsed = new URL(assertDefined(url));
    expect(parsed.origin + parsed.pathname).toBe('https://slack.com/oauth/v2/authorize');
    expect(parsed.searchParams.get('client_id')).toBe('slack-client-id-123');
    expect(parsed.searchParams.get('user_scope')).toBe(mod.SLACK_USER_SCOPES.join(','));
    expect(parsed.searchParams.get('redirect_uri')).toBe(mod.slackRedirectUri());
    expect(parsed.searchParams.get('state')).toBe('signed-state');
  });
});

describe('exchangeSlackCode', () => {
  it('short-circuits to deterministic fixtures in local/test mode', async () => {
    env.APP_MODE = 'test';
    const grant = await mod.exchangeSlackCode('mock', 'user_abcdefghijklmno');
    expect(grant).toEqual({
      teamId: 'T-MOCK',
      teamName: 'Mock Workspace',
      slackUserId: 'U-MOCK-user_abcdefg',
      accessToken: 'mock',
      scope: mod.SLACK_USER_SCOPES.join(','),
    });

    const botGrant = await mod.exchangeSlackCode('mock', 'user_abcdefghijklmno', 'bot');
    expect(botGrant).toMatchObject({
      teamId: 'T-MOCK',
      accessToken: 'mock-bot',
      botToken: 'mock-bot',
      botUserId: 'U-MOCK-BOT',
      tier: 'bot',
    });

    const presenceGrant = await mod.exchangeSlackCode(
      'mock',
      'user_abcdefghijklmno',
      'user_presence',
    );
    expect(presenceGrant).toMatchObject({
      scope: mod.SLACK_USER_PRESENCE_SCOPES.join(','),
      tier: 'user_presence',
    });
  });

  it('throws outside mock mode when the Slack app is not configured', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = undefined;
    env.SLACK_CLIENT_SECRET = undefined;
    await expect(mod.exchangeSlackCode('real-code', 'user_1')).rejects.toThrow(
      'The Slack app is not configured (SLACK_CLIENT_ID is unset)',
    );
  });

  it('exchanges a real code against oauth.v2.access and normalizes the grant', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    const fetchMock = vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
      expect(input).toBe('https://slack.com/api/oauth.v2.access');
      expect(init?.method).toBe('POST');
      const body = new URLSearchParams(init?.body as string);
      expect(body.get('client_id')).toBe('slack-client-id-123');
      expect(body.get('client_secret')).toBe('slack-client-secret-456');
      expect(body.get('code')).toBe('real-code');
      return new Response(
        JSON.stringify({
          ok: true,
          team: { id: 'T123', name: 'Real Workspace' },
          authed_user: { id: 'U123', access_token: 'xoxp-real', scope: 'channels:history' },
        }),
        { status: 200 },
      );
    });
    vi.stubGlobal('fetch', fetchMock);

    const grant = await mod.exchangeSlackCode('real-code', 'user_1');
    expect(grant).toEqual({
      teamId: 'T123',
      teamName: 'Real Workspace',
      slackUserId: 'U123',
      accessToken: 'xoxp-real',
      scope: 'channels:history',
    });
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('falls back to the team id as the name when Slack omits team.name', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              team: { id: 'T999' },
              authed_user: { id: 'U999', access_token: 'xoxp-real' },
            }),
            { status: 200 },
          ),
      ),
    );
    const grant = await mod.exchangeSlackCode('real-code', 'user_1');
    expect(grant.teamName).toBe('T999');
    expect(grant.scope).toBe('');
  });

  it('throws with the reported error when Slack refuses the exchange', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(JSON.stringify({ ok: false, error: 'invalid_code' }), { status: 200 }),
      ),
    );
    await expect(mod.exchangeSlackCode('bad-code', 'user_1')).rejects.toThrow(
      'Slack token exchange failed: invalid_code',
    );
  });

  it('throws a generic message when Slack refuses without naming an error', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ ok: false }), { status: 200 })),
    );
    await expect(mod.exchangeSlackCode('bad-code', 'user_1')).rejects.toThrow(
      'Slack token exchange failed: unknown error',
    );
  });

  it('throws when Slack reports ok but omits a required grant field', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';
    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({ ok: true, team: { id: 'T1' }, authed_user: { id: 'U1' } }),
            { status: 200 },
          ),
      ),
    );
    await expect(mod.exchangeSlackCode('code', 'user_1')).rejects.toThrow(
      'Slack token exchange returned no user grant',
    );
  });

  it('builds bot, presence, and capture authorize URLs and exchanges bot grants', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';

    const botUrl = new URL(assertDefined(mod.buildSlackAuthorizeUrl('s', { tier: 'bot' })));
    expect(botUrl.searchParams.get('scope')).toBe(mod.SLACK_BOT_SCOPES.join(','));
    expect(botUrl.searchParams.get('user_scope')).toBeNull();

    const presenceUrl = new URL(
      assertDefined(mod.buildSlackAuthorizeUrl('s', { tier: 'user_presence' })),
    );
    expect(presenceUrl.searchParams.get('user_scope')).toBe(
      mod.SLACK_USER_PRESENCE_SCOPES.join(','),
    );

    const captureUrl = new URL(
      assertDefined(mod.buildSlackAuthorizeUrl('s', { tier: 'user_capture' })),
    );
    expect(captureUrl.searchParams.get('user_scope')).toBe(mod.SLACK_USER_CAPTURE_SCOPES.join(','));

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              access_token: 'xoxb-bot-token',
              scope: 'commands,chat:write',
              bot_user_id: 'U_BOT_1',
              team: { id: 'T1', name: 'Acme' },
              authed_user: { id: 'U_ADMIN_1' },
            }),
            { status: 200 },
          ),
      ),
    );
    const botGrant = await mod.exchangeSlackCode('code', 'user_1', 'bot');
    expect(botGrant).toMatchObject({
      teamId: 'T1',
      teamName: 'Acme',
      accessToken: 'xoxb-bot-token',
      botToken: 'xoxb-bot-token',
      botUserId: 'U_BOT_1',
      botScope: 'commands,chat:write',
      tier: 'bot',
    });
  });

  it('throws on missing bot grant fields and falls back when optional bot fields are absent', async () => {
    env.APP_MODE = 'production';
    env.SLACK_CLIENT_ID = 'slack-client-id-123';
    env.SLACK_CLIENT_SECRET = 'slack-client-secret-456';

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () => new Response(JSON.stringify({ ok: true, team: { id: 'T1' } }), { status: 200 }),
      ),
    );
    await expect(mod.exchangeSlackCode('code', 'user_1', 'bot')).rejects.toThrow(
      'Slack token exchange returned no bot grant',
    );

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              access_token: 'xoxb-minimal',
              team: { id: 'T2' },
            }),
            { status: 200 },
          ),
      ),
    );
    const minimalBot = await mod.exchangeSlackCode('code', 'user_1', 'bot');
    expect(minimalBot).toEqual({
      teamId: 'T2',
      teamName: 'T2',
      slackUserId: 'T2',
      accessToken: 'xoxb-minimal',
      scope: '',
      botToken: 'xoxb-minimal',
      tier: 'bot',
    });

    vi.stubGlobal(
      'fetch',
      vi.fn(
        async () =>
          new Response(
            JSON.stringify({
              ok: true,
              access_token: 'xoxb-coinstalled',
              scope: 'chat:write',
              bot_user_id: 'U_BOT_2',
              team: { id: 'T3', name: 'Co-Installed' },
              authed_user: { id: 'U3', access_token: 'xoxp-user', scope: 'dnd:write' },
            }),
            { status: 200 },
          ),
      ),
    );
    const userWithBot = await mod.exchangeSlackCode('code', 'user_1', 'user_presence');
    expect(userWithBot).toEqual({
      teamId: 'T3',
      teamName: 'Co-Installed',
      slackUserId: 'U3',
      accessToken: 'xoxp-user',
      scope: 'dnd:write',
      botToken: 'xoxb-coinstalled',
      botUserId: 'U_BOT_2',
      botScope: 'chat:write',
      tier: 'user_presence',
    });
  });
});

describe('verifySlackRequestSignature and isSlackBotEcho', () => {
  it('accepts a fresh valid signature and rejects stale or tampered requests', async () => {
    const { createHmac } = await import('node:crypto');
    const secret = 'signing-secret-123';
    const rawBody = 'payload=%7B%22type%22%3A%22block_actions%22%7D';
    const nowMs = 1_750_000_000_000;
    const ts = String(Math.floor(nowMs / 1000));
    const sig = `v0=${createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`, 'utf8').digest('hex')}`;

    expect(
      mod.verifySlackRequestSignature({
        rawBody,
        headers: { 'x-slack-signature': sig, 'x-slack-request-timestamp': ts },
        signingSecret: secret,
        nowMs,
      }),
    ).toBe(true);

    expect(
      mod.verifySlackRequestSignature({
        rawBody,
        headers: { 'x-slack-signature': sig, 'x-slack-request-timestamp': ts },
        signingSecret: secret,
        nowMs: nowMs + 301_000,
      }),
    ).toBe(false);

    expect(
      mod.verifySlackRequestSignature({
        rawBody: `${rawBody}&tampered=1`,
        headers: { 'x-slack-signature': sig, 'x-slack-request-timestamp': ts },
        signingSecret: secret,
        nowMs,
      }),
    ).toBe(false);

    expect(
      mod.verifySlackRequestSignature({
        rawBody,
        headers: {},
        signingSecret: secret,
        nowMs,
      }),
    ).toBe(false);

    expect(
      mod.verifySlackRequestSignature({
        rawBody,
        headers: { 'x-slack-signature': sig, 'x-slack-request-timestamp': 'not-a-number' },
        signingSecret: secret,
        nowMs,
      }),
    ).toBe(false);

    expect(
      mod.verifySlackRequestSignature({
        rawBody,
        headers: { 'x-slack-signature': 'v0=short', 'x-slack-request-timestamp': ts },
        signingSecret: secret,
        nowMs,
      }),
    ).toBe(false);
  });

  it('detects bot_id, bot_message subtype, and own bot user id echoes', () => {
    expect(mod.isSlackBotEcho(null)).toBe(false);
    expect(mod.isSlackBotEcho(['not-an-object'])).toBe(false);
    expect(mod.isSlackBotEcho({ event: null })).toBe(false);
    expect(mod.isSlackBotEcho({ event: [] })).toBe(false);
    expect(mod.isSlackBotEcho({ event: { type: 'message', bot_id: 'B1', text: 'hi' } })).toBe(true);
    expect(
      mod.isSlackBotEcho({ event: { type: 'message', subtype: 'bot_message', text: 'hi' } }),
    ).toBe(true);
    expect(
      mod.isSlackBotEcho({ event: { type: 'message', user: 'U_BOT', text: 'hi' } }, 'U_BOT'),
    ).toBe(true);
    expect(
      mod.isSlackBotEcho({ event: { type: 'message', user: 'U_HUMAN', text: 'hi' } }, 'U_BOT'),
    ).toBe(false);
  });
});

describe('Wave 2 dispatch seams', () => {
  it('registers, invokes, and resets interaction and command handlers', async () => {
    mod.resetSlackInteractionHandler();
    mod.resetSlackCommandHandler();

    await expect(
      mod.dispatchSlackInteraction({ payload: {}, rawBody: '{}', receivedAt: new Date() }),
    ).resolves.toEqual({ status: 200, body: { ok: true, handled: false } });
    await expect(
      mod.dispatchSlackCommand({
        command: '/docket',
        text: 'now',
        teamId: 'T1',
        channelId: 'C1',
        userId: 'U1',
        triggerId: 'trg',
        responseUrl: 'https://hooks.slack.test/r',
      }),
    ).resolves.toMatchObject({ responseType: 'ephemeral' });

    mod.registerSlackInteractionHandler(async () => ({
      status: 200,
      body: { response_action: 'clear' },
    }));
    mod.registerSlackCommandHandler(async (cmd) => ({
      responseType: 'ephemeral',
      text: `Handled ${cmd.text}`,
    }));

    await expect(
      mod.dispatchSlackInteraction({ payload: {}, rawBody: '{}', receivedAt: new Date() }),
    ).resolves.toEqual({ status: 200, body: { response_action: 'clear' } });
    await expect(
      mod.dispatchSlackCommand({
        command: '/docket',
        text: 'now',
        teamId: 'T1',
        channelId: 'C1',
        userId: 'U1',
        triggerId: 'trg',
        responseUrl: 'https://hooks.slack.test/r',
      }),
    ).resolves.toEqual({ responseType: 'ephemeral', text: 'Handled now' });

    mod.registerSlackInteractionHandler(async () => undefined);
    await expect(
      mod.dispatchSlackInteraction({ payload: {}, rawBody: '{}', receivedAt: new Date() }),
    ).resolves.toEqual({ status: 200, body: { ok: true, handled: true } });

    mod.registerSlackInteractionHandler(async () => ({}));
    await expect(
      mod.dispatchSlackInteraction({ payload: {}, rawBody: '{}', receivedAt: new Date() }),
    ).resolves.toEqual({ status: 200, body: { ok: true, handled: true } });

    mod.resetSlackInteractionHandler();
    mod.resetSlackCommandHandler();
  });
});
