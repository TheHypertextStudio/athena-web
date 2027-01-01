/** A stored Slack event must reach the handler that answers it, not only the activity log. */
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient } from '@docket/integrations';

import { env } from '../../src/env';
import { getDb } from '../support/routes-harness';
import { seedOrgWithSlackTask, signSlackWebhook } from './slack-security-fixtures';

const SECRET = 'slack-event-delivery-secret-0123456789';

const mutableEnv = env as {
  APP_MODE: string;
  SLACK_SIGNING_SECRET: string | undefined;
  CREDENTIALS_ENCRYPTION_KEY: string | undefined;
};

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let ingest!: { request: (path: string, init?: RequestInit) => Response | Promise<Response> };

beforeAll(async () => {
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
  schema = await getDb();
  db = schema.db;
  ingest = (await import('../../src/routes/ingest')).default;
});

afterEach(() => {
  mutableEnv.APP_MODE = 'test';
  mutableEnv.SLACK_SIGNING_SECRET = undefined;
  vi.restoreAllMocks();
});

/** Seed a connected workspace whose member has linked their Slack account. */
async function seedLinkedWorkspace(slackTeamId: string, slackUserId: string) {
  const { sealCredential } = await import('../../src/lib/credentials');
  const fx = await seedOrgWithSlackTask(db, schema, {
    slackTeamId,
    slackUserId,
    title: 'Linked workspace',
  });
  await db.insert(schema.account).values([
    { userId: fx.userId, providerId: 'slack', accountId: slackUserId },
    {
      userId: fx.userId,
      providerId: 'slack',
      accountId: `bot:${slackTeamId}`,
      accessToken: sealCredential('mock-bot'),
    },
  ]);
  return fx;
}

/** Post one signed Events API delivery, as Slack would. */
async function deliver(teamId: string, eventId: string, event: Record<string, unknown>) {
  mutableEnv.APP_MODE = 'production';
  mutableEnv.SLACK_SIGNING_SECRET = SECRET;
  const rawBody = JSON.stringify({
    type: 'event_callback',
    team_id: teamId,
    event_id: eventId,
    event,
  });
  const res = await ingest.request('/slack', {
    method: 'POST',
    headers: signSlackWebhook(rawBody, SECRET),
    body: rawBody,
  });
  mutableEnv.APP_MODE = 'test';
  return res;
}

describe('Slack event delivery', () => {
  it('publishes App Home right after Slack is acknowledged', async () => {
    const publish = vi.spyOn(MockSlackClient.prototype, 'viewsPublish');
    const fx = await seedLinkedWorkspace('T_HOME', 'U_HOME');

    const res = await deliver('T_HOME', 'Ev_home', { type: 'app_home_opened', user: 'U_HOME' });
    expect(res.status).toBe(200);

    await vi.waitFor(async () => {
      expect(publish).toHaveBeenCalledWith(expect.objectContaining({ userId: 'U_HOME' }));
      const [row] = await db
        .select({ status: schema.inboundEvent.status })
        .from(schema.inboundEvent)
        .where(eq(schema.inboundEvent.externalEventId, `Ev_home:${fx.orgId}`));
      expect(row?.status).toBe('processed');
    });
  });

  it('answers once for a Slack workspace linked to two organizations', async () => {
    const publish = vi.spyOn(MockSlackClient.prototype, 'viewsPublish');
    await seedLinkedWorkspace('T_TWICE', 'U_TWICE');
    await seedOrgWithSlackTask(db, schema, { slackTeamId: 'T_TWICE', title: 'Second link' });

    await deliver('T_TWICE', 'Ev_twice', { type: 'app_home_opened', user: 'U_TWICE' });
    const { sweepInboundEvents } = await import('../../src/routes/event-sync');
    await vi.waitFor(async () => {
      await sweepInboundEvents(new Date());
      const rows = await db
        .select({ status: schema.inboundEvent.status })
        .from(schema.inboundEvent)
        .where(eq(schema.inboundEvent.eventType, 'app_home_opened'));
      expect(rows.every((row) => row.status === 'processed')).toBe(true);
    });

    expect(publish.mock.calls.filter(([input]) => input.userId === 'U_TWICE')).toHaveLength(1);
  });
});
