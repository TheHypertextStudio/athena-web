/**
 * `@docket/api` — tests for Slack OAuth install/connect initiation and bot-grant preservation.
 */
import type * as DbModule from '@docket/db';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { ActorCtx, AppEnv, AuthSession } from '../../src/context';
import { onError } from '../../src/error';
import { env } from '../../src/env';
import type * as SlackApp from '../../src/lib/slack-app';
import type * as IntegrationsSlackRoute from '../../src/routes/integrations-slack';
import type * as SlackSettingsRoute from '../../src/routes/slack-settings';
import { getDb, seedBaseOrg, seedUserWithHub } from '../support/routes-harness';

vi.hoisted(() => {
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

const mutableEnv = env as {
  APP_MODE: string;
  SLACK_CLIENT_ID: string | undefined;
  SLACK_CLIENT_SECRET: string | undefined;
};

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let slackOrgSettingsRoutes!: typeof SlackSettingsRoute.slackOrgSettingsRoutes;
let slackPersonalSettingsRoutes!: typeof SlackSettingsRoute.slackPersonalSettingsRoutes;
let integrationsSlack!: typeof IntegrationsSlackRoute.default;
let signSlackConnectState!: typeof SlackApp.signSlackConnectState;

let originalAppMode = 'test';

beforeAll(async () => {
  originalAppMode = mutableEnv.APP_MODE;
  schema = await getDb();
  db = schema.db;
  ({ slackOrgSettingsRoutes, slackPersonalSettingsRoutes } =
    await import('../../src/routes/slack-settings'));
  integrationsSlack = (await import('../../src/routes/integrations-slack')).default;
  ({ signSlackConnectState } = await import('../../src/lib/slack-app'));
});

afterEach(() => {
  mutableEnv.APP_MODE = originalAppMode;
  mutableEnv.SLACK_CLIENT_ID = undefined;
  mutableEnv.SLACK_CLIENT_SECRET = undefined;
});

function buildSession(userId: string): AuthSession {
  return {
    user: { id: userId, email: `${userId}@example.test`, name: 'Slack Tester' },
    session: { id: `sess-${userId}`, userId, expiresAt: new Date(Date.now() + 60_000) },
  } as unknown as AuthSession;
}

function mountOrgApp(actorCtx: ActorCtx, userId: string): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('actorCtx', actorCtx);
    c.set('session', buildSession(userId));
    await next();
  });
  app.route('/:orgId/integrations/slack', slackOrgSettingsRoutes);
  app.onError(onError);
  return app;
}

function mountPersonalApp(userId: string): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('session', buildSession(userId));
    await next();
  });
  app.route('/me/slack', slackPersonalSettingsRoutes);
  app.onError(onError);
  return app;
}

async function seedMemberOrg(): Promise<{ orgId: string; actorId: string; userId: string }> {
  const { orgId, humanActorId } = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Slack Member');
  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, humanActorId));
  return { orgId, actorId: humanActorId, userId };
}

describe('Slack OAuth install and connect initiation', () => {
  it('GET /orgs/:orgId/integrations/slack/install-url creates a Slack integration and returns a bot authorize URL', async () => {
    const { orgId, actorId, userId } = await seedMemberOrg();
    const app = mountOrgApp(
      { orgId, actorId, roleId: 'owner', capabilities: ['manage', 'contribute', 'view'] },
      userId,
    );

    const res = await app.request(`/${orgId}/integrations/slack/install-url`);
    expect(res.status).toBe(200);
    const body = (await res.json()) as { url: string };
    expect(body.url).toContain('/internal/integrations/slack/callback');

    const secondRes = await app.request(`/${orgId}/integrations/slack/install-url`);
    expect(secondRes.status).toBe(200);
    const rows = await db
      .select()
      .from(schema.integration)
      .where(eq(schema.integration.organizationId, orgId));
    expect(rows.filter((row) => row.provider === 'slack')).toHaveLength(1);
  });

  it('GET /orgs/:orgId/integrations/slack/install-url rejects callers without manage capability', async () => {
    const { orgId, actorId, userId } = await seedMemberOrg();
    const app = mountOrgApp(
      { orgId, actorId, roleId: 'member', capabilities: ['contribute', 'view'] },
      userId,
    );
    const res = await app.request(`/${orgId}/integrations/slack/install-url`);
    expect(res.status).toBe(403);
  });

  it('returns 409 from /install-url and /connect when Slack credentials are unset in production', async () => {
    const { orgId, actorId, userId } = await seedMemberOrg();
    mutableEnv.APP_MODE = 'production';
    mutableEnv.SLACK_CLIENT_ID = undefined;
    mutableEnv.SLACK_CLIENT_SECRET = undefined;

    const orgApp = mountOrgApp(
      { orgId, actorId, roleId: 'owner', capabilities: ['manage', 'contribute', 'view'] },
      userId,
    );
    const orgRes = await orgApp.request(`/${orgId}/integrations/slack/install-url`);
    expect(orgRes.status).toBe(409);

    const personalApp = mountPersonalApp(userId);
    const meRes = await personalApp.request(`/me/slack/connect?orgId=${encodeURIComponent(orgId)}`);
    expect(meRes.status).toBe(409);
  });

  it('GET /me/slack/connect resolves an org with or without ?orgId= and enforces membership', async () => {
    const { orgId, userId } = await seedMemberOrg();
    const outsiderId = await seedUserWithHub(db, schema, 'Outsider');

    const memberApp = mountPersonalApp(userId);
    const withOrgRes = await memberApp.request(
      `/me/slack/connect?orgId=${encodeURIComponent(orgId)}`,
    );
    expect(withOrgRes.status).toBe(200);
    expect(((await withOrgRes.json()) as { url: string }).url).toContain(
      '/internal/integrations/slack/callback',
    );

    const withoutOrgRes = await memberApp.request('/me/slack/connect');
    expect(withoutOrgRes.status).toBe(200);

    const outsiderApp = mountPersonalApp(outsiderId);
    const forbiddenRes = await outsiderApp.request(
      `/me/slack/connect?orgId=${encodeURIComponent(orgId)}`,
    );
    expect(forbiddenRes.status).toBe(403);

    const noOrgRes = await outsiderApp.request('/me/slack/connect');
    expect(noOrgRes.status).toBe(409);
  });

  it('preserves an existing bot credentialsRef when a personal user_presence callback completes', async () => {
    const { orgId, actorId, userId } = await seedMemberOrg();
    const [row] = await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        externalAccountId: 'B-BOT-1',
        connection: {
          externalWorkspaceId: 'T-BOT-1',
          account: 'Acme HQ',
          credentialsRef: 'account:slack:bot:T-BOT-1',
          appActorId: 'U-BOT-1',
        },
        createdBy: actorId,
      })
      .returning();
    if (!row) throw new Error('Failed to seed bot integration');

    const state = signSlackConnectState({
      integrationId: row.id,
      orgId,
      userId,
      tier: 'user_presence',
    });
    const res = await integrationsSlack.request(
      `/callback?code=mock&state=${encodeURIComponent(state)}`,
    );
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toContain('/settings/connections/slack?slack=connected');

    const [after] = await db
      .select()
      .from(schema.integration)
      .where(eq(schema.integration.id, row.id));
    expect(after?.connection.credentialsRef).toBe('account:slack:bot:T-BOT-1');
    expect(after?.connection.appActorId).toBe('U-BOT-1');
    expect(after?.externalAccountId).toBe('B-BOT-1');
  });
});
