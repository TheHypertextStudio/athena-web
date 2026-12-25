import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import { resolveProductCapability } from '@docket/billing/application/entitlement';
import type {
  db as DbType,
  organization as OrgTable,
  organizationBillingAccount as AccountTable,
  organizationProductEntitlement as ProductTable,
} from '@docket/db';

import type { ActorCtx, AppEnv, AuthSession } from '../../src/context';
import { onError } from '../../src/error';
import type billingRouter from '../../src/routes/billing';
import '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { clearDocketPro, fakeSession } from '../support/routes-harness';
import { assertDefined } from '@docket/test-utils';

let db!: typeof DbType;
let organization!: typeof OrgTable;
let organizationBillingAccount!: typeof AccountTable;
let organizationProductEntitlement!: typeof ProductTable;
let billing!: typeof billingRouter;

function billingApp(
  orgId: string,
  capabilities: readonly string[] = ['manage'],
  session: AuthSession = fakeSession('trial-user', 'Trial User', 'trial@example.com'),
) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const ctx: ActorCtx = { orgId, actorId: 'actor_test', roleId: 'role_test', capabilities };
    c.set('session', session);
    c.set('actorCtx', ctx);
    await next();
  });
  app.route('/', billing);
  app.onError(onError);
  return app;
}

beforeAll(async () => {
  const { env } = await import('../../src/env');
  Reflect.set(env, 'BILLING_ENABLED', true);
  const dbmod = await getMigratedDb();
  db = dbmod.db;
  organization = dbmod.organization;
  organizationBillingAccount = dbmod.organizationBillingAccount;
  organizationProductEntitlement = dbmod.organizationProductEntitlement;
  billing = (await import('../../src/routes/billing')).default;
});

async function makeBareOrg(isPersonal = false): Promise<string> {
  const slug = `trial-${Math.random().toString(36).slice(2, 10)}`;
  const rows = await db
    .insert(organization)
    .values({ name: slug, slug, isPersonal, lifecycleState: 'active' })
    .returning({ id: organization.id });
  const id = assertDefined(rows[0]).id;
  await clearDocketPro(db, await import('@docket/db'), id);
  return id;
}

describe('POST /billing/trial', () => {
  it('starts a 14-day complimentary trial matching workspace SKU (Pro personal, Teams shared)', async () => {
    const personalOrgId = await makeBareOrg(true);
    const sharedOrgId = await makeBareOrg(false);
    const before = await resolveProductCapability(db, personalOrgId, 'integrations');
    expect(before.kind).toBe('product-required');

    const res = await billingApp(personalOrgId).request('/trial', { method: 'POST' });
    expect(res.status).toBe(201);
    const body = (await res.json()) as {
      productKey: string;
      name: string;
      status: string;
      source: string;
      trialEndsAt: string | null;
      cancelAtPeriodEnd: boolean;
    };
    expect(body.productKey).toBe('docket_pro');
    expect(body.name).toBe('Docket Pro');
    expect(body.status).toBe('trialing');
    expect(body.source).toBe('complimentary');
    expect(body.cancelAtPeriodEnd).toBe(true);
    expect(body.trialEndsAt).toBeTypeOf('string');

    const after = await resolveProductCapability(db, personalOrgId, 'integrations');
    expect(after).toEqual({
      kind: 'entitled',
      productKey: 'docket_pro',
      source: 'complimentary',
    });

    const teamsRes = await billingApp(sharedOrgId).request('/trial', { method: 'POST' });
    expect(teamsRes.status).toBe(201);
    await expect(teamsRes.json()).resolves.toMatchObject({
      productKey: 'docket_teams',
      name: 'Docket for Teams',
      status: 'trialing',
      source: 'complimentary',
      cancelAtPeriodEnd: true,
    });
    await expect(resolveProductCapability(db, sharedOrgId, 'shared_work')).resolves.toEqual({
      kind: 'entitled',
      productKey: 'docket_teams',
      source: 'complimentary',
    });

    const [acct] = await db
      .select({ trialConsumedAt: organizationBillingAccount.trialConsumedAt })
      .from(organizationBillingAccount)
      .where(eq(organizationBillingAccount.organizationId, personalOrgId));
    expect(acct?.trialConsumedAt).toBeInstanceOf(Date);
  });

  it('rejects a second trial attempt with 409 and stops granting access once expired', async () => {
    const orgId = await makeBareOrg();
    const first = await billingApp(orgId).request('/trial', { method: 'POST' });
    expect(first.status).toBe(201);

    const second = await billingApp(orgId).request('/trial', { method: 'POST' });
    expect(second.status).toBe(409);

    // Expire the trial row and verify capability resolution denies access cleanly.
    const expiredAt = new Date(Date.now() - 60_000);
    await db
      .update(organizationProductEntitlement)
      .set({ trialEndsAt: expiredAt, currentPeriodEnd: expiredAt })
      .where(eq(organizationProductEntitlement.organizationId, orgId));

    const resolved = await resolveProductCapability(db, orgId, 'integrations');
    expect(resolved.kind).toBe('product-required');

    // A third trial attempt stays rejected because trialConsumedAt was stamped.
    const third = await billingApp(orgId).request('/trial', { method: 'POST' });
    expect(third.status).toBe(409);
  });

  it('allows an org on a complimentary trial to upgrade through POST /checkout', async () => {
    const orgId = await makeBareOrg();
    const trial = await billingApp(orgId).request('/trial', { method: 'POST' });
    expect(trial.status).toBe(201);

    const checkout = await billingApp(orgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(checkout.status).toBe(200);
    const body = (await checkout.json()) as { url: string };
    expect(body.url).toMatch(/^https?:\/\//);
  });
});
