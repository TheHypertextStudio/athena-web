import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import type { db as DbType, organization as OrgTable } from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type { ActorCtx, AppEnv, AuthSession } from '../../src/context';
import { onError } from '../../src/error';
import type billingRouter from '../../src/routes/billing';
import type integrationsRouter from '../../src/routes/integrations';
import '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { clearDocketPro, fakeSession } from '../support/routes-harness';

let db!: typeof DbType;
let organization!: typeof OrgTable;
let billing!: typeof billingRouter;
let integrations!: typeof integrationsRouter;

function mountBillingAndIntegrations(
  orgId: string,
  capabilities: readonly string[],
  session: AuthSession = fakeSession('trial-user', 'Trial User', 'trial@example.com'),
) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const ctx: ActorCtx = { orgId, actorId: 'actor_trial', roleId: 'role_trial', capabilities };
    c.set('session', session);
    c.set('actorCtx', ctx);
    await next();
  });
  app.route('/billing', billing);
  app.route('/integrations', integrations);
  app.onError(onError);
  return app;
}

beforeAll(async () => {
  const dbmod = await getMigratedDb();
  db = dbmod.db;
  organization = dbmod.organization;
  billing = (await import('../../src/routes/billing')).default;
  integrations = (await import('../../src/routes/integrations')).default;
});

async function makeFreshOrg(): Promise<string> {
  const slug = `trial-${Math.random().toString(36).slice(2, 10)}`;
  const rows = await db
    .insert(organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: organization.id });
  const id = assertDefined(rows[0]).id;
  await clearDocketPro(db, await import('@docket/db'), id);
  return id;
}

describe('POST /billing/trial', () => {
  it('activates a 14-day Docket Pro trial and immediately unlocks integrations', async () => {
    const orgId = await makeFreshOrg();
    const app = mountBillingAndIntegrations(orgId, ['manage']);

    const trialRes = await app.request('/billing/trial', { method: 'POST' });
    expect(trialRes.status).toBe(201);
    const product = (await trialRes.json()) as {
      productKey: string;
      status: string;
      trialEndsAt: string | null;
    };
    expect(product.productKey).toBe('docket_pro');
    expect(product.status).toBe('trialing');
    expect(product.trialEndsAt).toBeTruthy();

    const listInt = await app.request('/integrations', { method: 'GET' });
    expect(listInt.status).toBe(200);
  });

  it('rejects a second trial attempt with 409', async () => {
    const orgId = await makeFreshOrg();
    const app = mountBillingAndIntegrations(orgId, ['manage']);

    const first = await app.request('/billing/trial', { method: 'POST' });
    expect(first.status).toBe(201);

    const second = await app.request('/billing/trial', { method: 'POST' });
    expect(second.status).toBe(409);
  });
});
