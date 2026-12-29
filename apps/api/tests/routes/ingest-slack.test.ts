import { createHmac } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { env } from '../../src/env';
import { SLACK_DISCONNECTED_COPY } from '../../src/lib/slack-app';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

const mutableEnv = env as {
  APP_MODE: string;
  SLACK_SIGNING_SECRET: string | undefined;
};

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let ingest!: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  ingest = (await import('../../src/routes/ingest')).default;
});

afterEach(() => {
  mutableEnv.APP_MODE = 'test';
  mutableEnv.SLACK_SIGNING_SECRET = undefined;
});

function slackHeaders(
  rawBody: string,
  secret: string,
  tsOverride?: number,
): Record<string, string> {
  const ts = String(tsOverride ?? Math.floor(Date.now() / 1000));
  const sig = `v0=${createHmac('sha256', secret).update(`v0:${ts}:${rawBody}`, 'utf8').digest('hex')}`;
  return {
    'content-type': 'application/json',
    'x-slack-signature': sig,
    'x-slack-request-timestamp': ts,
  };
}

async function seedSlackIntegration(teamId: string, appActorId?: string) {
  const { orgId, humanActorId } = await seedBaseOrg(db, schema);
  const row = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        createdBy: humanActorId,
        connection: {
          externalWorkspaceId: teamId,
          ...(appActorId ? { appActorId } : {}),
        },
      })
      .returning(),
  );
  return { orgId, integrationId: row.id };
}

describe('POST /internal/ingest/slack', () => {
  it('echoes url_verification challenge after verifying signature', async () => {
    const secret = 'slack-ingest-secret-0123456789';
    mutableEnv.APP_MODE = 'production';
    mutableEnv.SLACK_SIGNING_SECRET = secret;

    const rawBody = JSON.stringify({ type: 'url_verification', challenge: 'challenge_abc' });
    const bad = await ingest.request('/slack', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-slack-signature': 'v0=invalid',
        'x-slack-request-timestamp': String(Math.floor(Date.now() / 1000)),
      },
      body: rawBody,
    });
    expect(bad.status).toBe(400);

    const ok = await ingest.request('/slack', {
      method: 'POST',
      headers: slackHeaders(rawBody, secret),
      body: rawBody,
    });
    expect(ok.status).toBe(200);
    expect(await ok.json()).toEqual({ challenge: 'challenge_abc' });
  });

  it('rejects stale signatures past the 300s replay window', async () => {
    const secret = 'slack-ingest-secret-0123456789';
    mutableEnv.APP_MODE = 'production';
    mutableEnv.SLACK_SIGNING_SECRET = secret;

    const rawBody = JSON.stringify({
      type: 'event_callback',
      team_id: 'T_STALE',
      event_id: 'Ev_stale',
      event: { type: 'app_mention', user: 'U1', text: 'hi' },
    });
    const staleTs = Math.floor(Date.now() / 1000) - 600;
    const res = await ingest.request('/slack', {
      method: 'POST',
      headers: slackHeaders(rawBody, secret, staleTs),
      body: rawBody,
    });
    expect(res.status).toBe(400);
  });

  it('drops bot_id, bot_message, and own bot user id echoes without writing inbound_event', async () => {
    await seedSlackIntegration('T_ECHO', 'U_OWN_BOT');

    const payloads = [
      {
        type: 'event_callback',
        team_id: 'T_ECHO',
        event_id: 'Ev_echo_1',
        event: { type: 'message', bot_id: 'B1', text: 'bot' },
      },
      {
        type: 'event_callback',
        team_id: 'T_ECHO',
        event_id: 'Ev_echo_2',
        event: { type: 'message', subtype: 'bot_message', text: 'bot' },
      },
      {
        type: 'event_callback',
        team_id: 'T_ECHO',
        event_id: 'Ev_echo_3',
        event: { type: 'message', user: 'U_OWN_BOT', text: 'self' },
      },
    ];

    for (const payload of payloads) {
      const res = await ingest.request('/slack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(payload),
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toEqual({ received: true, ignored: 'bot_echo' });
    }
  });

  it('persists verified events to inbound_event WAL and ACKs 200', async () => {
    const { orgId, integrationId } = await seedSlackIntegration('T_WAL_1', 'U_BOT_1');
    const rawBody = JSON.stringify({
      type: 'event_callback',
      team_id: 'T_WAL_1',
      event_id: 'Ev_wal_1',
      event: { type: 'app_mention', user: 'U_HUMAN', channel: 'C1', text: '<@U_BOT_1> hi' },
    });

    const res = await ingest.request('/slack', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: rawBody,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ received: true, routed: true });

    const [row] = await db
      .select()
      .from(schema.inboundEvent)
      .where(eq(schema.inboundEvent.externalEventId, `Ev_wal_1:${orgId}`));
    expect(row?.organizationId).toBe(orgId);
    expect(row?.integrationId).toBe(integrationId);
    expect(row?.provider).toBe('slack');
    expect(row?.eventType).toBe('app_mention');
    expect(row?.signatureVerified).toBe(true);
  });

  it.each(['tokens_revoked', 'app_uninstalled'])(
    'flips integration to error on %s with application-owned copy',
    async (eventType) => {
      const teamId = `T_REV_${eventType}`;
      const { integrationId } = await seedSlackIntegration(teamId);

      const res = await ingest.request('/slack', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          type: 'event_callback',
          team_id: teamId,
          event_id: `Ev_${eventType}`,
          event: { type: eventType },
        }),
      });
      expect(res.status).toBe(200);

      const row = one(
        await db.select().from(schema.integration).where(eq(schema.integration.id, integrationId)),
      );
      expect(row.status).toBe('error');
      expect(row.lastErrorKind).toBe('auth');
      expect(row.lastError).toBe(SLACK_DISCONNECTED_COPY);
    },
  );
});
