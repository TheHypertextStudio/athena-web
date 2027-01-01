/**
 * `@docket/api` — the Slack OAuth connect callback: signed-state guards, the local/test mock
 * exchange (deterministic T-MOCK fixtures), account-row + integration stamping, and truthful
 * error recording. (The authorize-URL/exchange internals are unit-tested in slack-app.test.ts.)
 */
import { createHmac } from 'node:crypto';
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import { env } from '../../src/env';
import { getDb, one, seedBaseOrg, seedUserWithHub } from '../support/routes-harness';

import { unsealCredential } from '../../src/lib/credentials';
import type * as SlackApp from '../../src/lib/slack-app';
import { assertDefined } from '@docket/test-utils';

const mutableEnv = env as { SLACK_SIGNING_SECRET: string | undefined };

vi.hoisted(() => {
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let app!: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };
let slackApp!: typeof SlackApp;
let signSlackConnectState!: typeof SlackApp.signSlackConnectState;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  app = (await import('../../src/routes/integrations-slack')).default;
  slackApp = await import('../../src/lib/slack-app');
  ({ signSlackConnectState } = slackApp);
});

afterEach(() => {
  mutableEnv.SLACK_SIGNING_SECRET = undefined;
  slackApp.resetSlackInteractionHandler();
  slackApp.resetSlackCommandHandler();
});

/** Seed a pending Slack integration owned by a fresh org + user; returns all the ids. */
async function seedPendingSlack(): Promise<{
  orgId: string;
  userId: string;
  integrationId: string;
}> {
  const { orgId, humanActorId } = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Slacker');
  const row = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'pending',
        createdBy: humanActorId,
      })
      .returning({ id: schema.integration.id }),
  );
  return { orgId, userId, integrationId: row.id };
}

describe('GET /internal/integrations/slack/callback', () => {
  it('redirects to the web root with ?slack=error when no state is present', async () => {
    const res = await app.request('/callback?code=mock');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/?slack=error');
  });

  it('redirects with an error for a tampered/garbage state', async () => {
    const res = await app.request('/callback?code=mock&state=garbage');
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('slack=error');
  });

  it('redirects with an error for an expired state', async () => {
    const { orgId, userId, integrationId } = await seedPendingSlack();
    const past = Date.now() - 60 * 60_000;
    const state = signSlackConnectState({ integrationId, orgId, userId }, past);
    const res = await app.request(`/callback?code=mock&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('slack=error');
  });

  it('redirects with an error when the state names a missing integration', async () => {
    const { orgId, userId } = await seedPendingSlack();
    const state = signSlackConnectState({ integrationId: 'intg_missing', orgId, userId });
    const res = await app.request(`/callback?code=mock&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('slack=error');
  });

  it('records a user cancel (?error=access_denied, no code) as an integration error', async () => {
    const { orgId, userId, integrationId } = await seedPendingSlack();
    const state = signSlackConnectState({ integrationId, orgId, userId });
    const res = await app.request(
      `/callback?error=access_denied&state=${encodeURIComponent(state)}`,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('slack=error');
    const row = one(
      await db
        .select({ status: schema.integration.status, lastError: schema.integration.lastError })
        .from(schema.integration)
        .where(eq(schema.integration.id, integrationId)),
    );
    expect(row.status).toBe('error');
    expect(row.lastError).toBe('Slack authorization was canceled before finishing.');
  });

  it('records a generic error when Slack omits code with a non-cancel error', async () => {
    const { orgId, userId, integrationId } = await seedPendingSlack();
    const state = signSlackConnectState({ integrationId, orgId, userId });
    const res = await app.request(
      `/callback?error=server_error&state=${encodeURIComponent(state)}`,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('slack=error');
    const row = one(
      await db
        .select({ status: schema.integration.status, lastError: schema.integration.lastError })
        .from(schema.integration)
        .where(eq(schema.integration.id, integrationId)),
    );
    expect(row.status).toBe('error');
    expect(row.lastError).toBe(
      'Slack authorization could not be completed. Try reconnecting from Settings.',
    );
  });

  it('connects the integration and stores the user grant on the happy (mock) path', async () => {
    const { orgId, userId, integrationId } = await seedPendingSlack();
    const state = signSlackConnectState({ integrationId, orgId, userId });
    const res = await app.request(`/callback?code=mock&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(302);
    // The return lands on the org's nested Slack settings page, where the ?slack= flag is read.
    expect(res.headers.get('location')).toContain(
      `/orgs/${orgId}/settings/connections/slack?slack=connected`,
    );

    const slackUserId = `U-MOCK-${userId.slice(0, 12)}`;
    const row = one(
      await db.select().from(schema.integration).where(eq(schema.integration.id, integrationId)),
    );
    expect(row.status).toBe('connected');
    expect(row.externalAccountId).toBe(slackUserId);
    expect(row.connection.externalWorkspaceId).toBe('T-MOCK');
    expect(row.connection.account).toBe('Mock Workspace');
    expect(row.connection.credentialsRef).toBe(`account:slack:${slackUserId}`);

    const acct = one(
      await db
        .select({ accessToken: schema.account.accessToken, scope: schema.account.scope })
        .from(schema.account)
        .where(
          and(
            eq(schema.account.userId, userId),
            eq(schema.account.providerId, 'slack'),
            eq(schema.account.accountId, slackUserId),
          ),
        ),
    );
    expect(unsealCredential(assertDefined(acct.accessToken))).toBe('mock');
    expect(acct.scope).toBe('users.profile:write,dnd:write');
  });

  it('reconnecting updates the existing account row instead of duplicating it', async () => {
    const { orgId, userId, integrationId } = await seedPendingSlack();
    const state = signSlackConnectState({ integrationId, orgId, userId });
    await app.request(`/callback?code=mock&state=${encodeURIComponent(state)}`);
    await app.request(`/callback?code=mock&state=${encodeURIComponent(state)}`);
    const rows = await db
      .select({ id: schema.account.id })
      .from(schema.account)
      .where(and(eq(schema.account.userId, userId), eq(schema.account.providerId, 'slack')));
    expect(rows).toHaveLength(1);
  });

  it('stores a sealed workspace bot token on the bot install tier', async () => {
    const { orgId, userId, integrationId } = await seedPendingSlack();
    const state = signSlackConnectState({ integrationId, orgId, userId, tier: 'bot' });
    const res = await app.request(`/callback?code=mock&state=${encodeURIComponent(state)}`);
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain(
      `/orgs/${orgId}/settings/connections/slack?slack=connected`,
    );

    const row = one(
      await db.select().from(schema.integration).where(eq(schema.integration.id, integrationId)),
    );
    expect(row.status).toBe('connected');
    expect(row.connection.credentialsRef).toBe('account:slack:bot:T-MOCK');
    expect(row.connection.appActorId).toBe('U-MOCK-BOT');

    const acct = one(
      await db
        .select({ accessToken: schema.account.accessToken, scope: schema.account.scope })
        .from(schema.account)
        .where(
          and(
            eq(schema.account.userId, userId),
            eq(schema.account.providerId, 'slack'),
            eq(schema.account.accountId, 'bot:T-MOCK'),
          ),
        ),
    );
    expect(unsealCredential(assertDefined(acct.accessToken))).toBe('mock-bot');
    expect(acct.scope).toBe('commands,chat:write,reactions:write,links:read,links:write');
  });
});

function signSlackEdgeBody(rawBody: string, secret: string): Record<string, string> {
  const ts = String(Math.floor(Date.now() / 1000));
  const sig = `v0=${createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`, 'utf8').digest('hex')}`;
  return { 'x-slack-signature': sig, 'x-slack-request-timestamp': ts };
}

describe('POST /internal/integrations/slack/interactions', () => {
  it('verifies HMAC over form-urlencoded payload= and delegates to the interaction seam', async () => {
    const secret = 'slack-edge-secret-0123456789abcdef';
    mutableEnv.SLACK_SIGNING_SECRET = secret;
    const rawBody = new URLSearchParams({
      payload: JSON.stringify({ type: 'block_actions', user: { id: 'U1' } }),
    }).toString();

    const rejected = await app.request('/interactions', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-slack-signature': 'v0=bad',
        'x-slack-request-timestamp': String(Math.floor(Date.now() / 1000)),
      },
      body: rawBody,
    });
    expect(rejected.status).toBe(401);

    let capturedType: unknown;
    slackApp.registerSlackInteractionHandler(async (input) => {
      capturedType = input.payload['type'];
      return { status: 200, body: { ok: true, handled: true } };
    });

    const accepted = await app.request('/interactions', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...signSlackEdgeBody(rawBody, secret),
      },
      body: rawBody,
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toEqual({ ok: true, handled: true });
    expect(capturedType).toBe('block_actions');
  });

  it('accepts JSON interaction payloads and rejects malformed, missing, or array payloads', async () => {
    mutableEnv.SLACK_SIGNING_SECRET = undefined;
    slackApp.registerSlackInteractionHandler(async () => ({
      status: 200,
      body: { ok: true, source: 'json' },
    }));

    const missingFormPayload = await app.request('/interactions', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: 'other=value',
    });
    expect(missingFormPayload.status).toBe(400);

    const invalidJson = await app.request('/interactions', {
      method: 'POST',
      body: '{not-json',
    });
    expect(invalidJson.status).toBe(400);

    const arrayJson = await app.request('/interactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '[]',
    });
    expect(arrayJson.status).toBe(400);

    const validJson = await app.request('/interactions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ type: 'view_submission' }),
    });
    expect(validJson.status).toBe(200);
    expect(await validJson.json()).toEqual({ ok: true, source: 'json' });
  });
});

describe('POST /internal/integrations/slack/commands', () => {
  it('verifies HMAC and delegates /docket commands to the command seam', async () => {
    const secret = 'slack-cmd-secret-0123456789abcdef';
    mutableEnv.SLACK_SIGNING_SECRET = secret;
    const rawBody = new URLSearchParams({
      command: '/docket',
      text: 'now',
      team_id: 'T1',
      channel_id: 'C1',
      user_id: 'U1',
      trigger_id: 'trg_1',
      response_url: 'https://hooks.slack.test/r',
    }).toString();

    const rejected = await app.request('/commands', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        'x-slack-signature': 'v0=invalid',
        'x-slack-request-timestamp': String(Math.floor(Date.now() / 1000)),
      },
      body: rawBody,
    });
    expect(rejected.status).toBe(401);

    slackApp.registerSlackCommandHandler(async (cmd) => ({
      responseType: 'ephemeral',
      text: `Active task for ${cmd.userId}`,
    }));

    const res = await app.request('/commands', {
      method: 'POST',
      headers: {
        'content-type': 'application/x-www-form-urlencoded',
        ...signSlackEdgeBody(rawBody, secret),
      },
      body: rawBody,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      response_type: 'ephemeral',
      text: 'Active task for U1',
    });
  });

  it('rejects incomplete commands and forwards optional blocks with default response type', async () => {
    mutableEnv.SLACK_SIGNING_SECRET = undefined;
    const missing = await app.request('/commands', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ command: '/docket', team_id: 'T1' }).toString(),
    });
    expect(missing.status).toBe(400);

    slackApp.registerSlackCommandHandler(async () => ({
      text: 'Minimal command response',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Hello' } }],
    }));

    const minimal = await app.request('/commands', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        command: '/docket',
        team_id: 'T1',
        channel_id: 'C1',
        user_id: 'U1',
      }).toString(),
    });
    expect(minimal.status).toBe(200);
    expect(await minimal.json()).toEqual({
      response_type: 'ephemeral',
      text: 'Minimal command response',
      blocks: [{ type: 'section', text: { type: 'mrkdwn', text: 'Hello' } }],
    });
  });
});
