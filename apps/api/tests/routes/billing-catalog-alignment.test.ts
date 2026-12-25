/**
 * Anti-drift tests proving `apps/api` billing summary, trials, checkout SKUs,
 * discounts, and trusted-origin redirects remain locked to `@docket/billing/catalog`.
 */
import {
  BILLING_CURRENCY,
  BILLING_INTERVAL,
  DISCOUNT_PROGRAMS,
  DOCKET_PRO_MONTHLY_LOOKUP_KEY,
  DOCKET_PRO_MONTHLY_PRICE_CENTS,
  DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS,
  DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
  PLAN_CATALOG,
} from '@docket/billing/catalog';
import { resolveProductCapability } from '@docket/billing/application/entitlement';
import { billingDiscountAward } from '@docket/db';
import type { db as DbType, organization as OrgTable } from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type { ActorCtx, AppEnv, AuthSession } from '../../src/context';
import { getContainer } from '../../src/container';
import { onError } from '../../src/error';
import type billingRouter from '../../src/routes/billing';
import '../support/auth-mock';
import { getMigratedDb } from '../support/db';
import { clearDocketPro, fakeSession } from '../support/routes-harness';

let db!: typeof DbType;
let organization!: typeof OrgTable;
let billing!: typeof billingRouter;

function billingApp(
  orgId: string,
  capabilities: readonly string[] = ['manage'],
  session: AuthSession = fakeSession('catalog-user', 'Catalog User', 'catalog@example.com'),
) {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const ctx: ActorCtx = { orgId, actorId: 'actor_catalog', roleId: 'role_catalog', capabilities };
    c.set('session', session);
    c.set('actorCtx', ctx);
    await next();
  });
  app.route('/', billing);
  app.onError(onError);
  return app;
}

async function seedWorkspace(isPersonal: boolean): Promise<string> {
  const slug = `catalog-${isPersonal ? 'personal' : 'shared'}-${Math.random().toString(36).slice(2, 10)}`;
  const rows = await db
    .insert(organization)
    .values({ name: slug, slug, isPersonal, lifecycleState: 'active' })
    .returning({ id: organization.id });
  const id = assertDefined(rows[0]).id;
  await clearDocketPro(db, await import('@docket/db'), id);
  return id;
}

beforeAll(async () => {
  const { env } = await import('../../src/env');
  Reflect.set(env, 'BILLING_ENABLED', true);
  const dbmod = await getMigratedDb();
  db = dbmod.db;
  organization = dbmod.organization;
  billing = (await import('../../src/routes/billing')).default;
});

describe('billing API alignment with @docket/billing/catalog', () => {
  it('derives GET /billing listPrice directly from catalog for personal Pro and shared Teams', async () => {
    const personalOrgId = await seedWorkspace(true);
    const sharedOrgId = await seedWorkspace(false);

    const personalRes = await billingApp(personalOrgId, ['view']).request('/');
    expect(personalRes.status).toBe(200);
    await expect(personalRes.json()).resolves.toMatchObject({
      organizationId: personalOrgId,
      accessMode: 'writable',
      listPrice: {
        amount: PLAN_CATALOG.docket_pro.monthlyPriceCents,
        currency: BILLING_CURRENCY,
        interval: BILLING_INTERVAL,
      },
    });

    const sharedRes = await billingApp(sharedOrgId, ['view']).request('/');
    expect(sharedRes.status).toBe(200);
    await expect(sharedRes.json()).resolves.toMatchObject({
      organizationId: sharedOrgId,
      accessMode: 'read_only',
      listPrice: {
        amount: PLAN_CATALOG.docket_teams.monthlyPriceCents,
        currency: BILLING_CURRENCY,
        interval: BILLING_INTERVAL,
      },
    });
  });

  it('wires checkout SKUs, lookup keys, and trial days from catalog for Pro and Teams', async () => {
    const personalOrgId = await seedWorkspace(true);
    const sharedOrgId = await seedWorkspace(false);
    const createCheckout = vi.spyOn(getContainer().billing, 'createCheckoutSession');

    const proCheckout = await billingApp(personalOrgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planKey: 'docket_pro' }),
    });
    expect(proCheckout.status).toBe(200);
    expect(createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: personalOrgId,
        productKey: 'docket_pro',
        priceKey: DOCKET_PRO_MONTHLY_LOOKUP_KEY,
        trialDays: PLAN_CATALOG.docket_pro.trialDays,
      }),
    );

    const teamsCheckout = await billingApp(sharedOrgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planKey: 'docket_teams' }),
    });
    expect(teamsCheckout.status).toBe(200);
    expect(createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        referenceId: sharedOrgId,
        productKey: 'docket_teams',
        priceKey: DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
        trialDays: PLAN_CATALOG.docket_teams.trialDays,
      }),
    );

    createCheckout.mockRestore();
  });

  it('rejects mismatched SKU requests across personal and shared workspaces', async () => {
    const personalOrgId = await seedWorkspace(true);
    const sharedOrgId = await seedWorkspace(false);

    const teamsOnPersonal = await billingApp(personalOrgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planKey: 'docket_teams' }),
    });
    expect(teamsOnPersonal.status).toBe(409);

    const proOnShared = await billingApp(sharedOrgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ planKey: 'docket_pro' }),
    });
    expect(proOnShared.status).toBe(409);
  });

  it('supports cardless trials and capability resolution for both docket_pro and docket_teams', async () => {
    const personalOrgId = await seedWorkspace(true);
    const sharedOrgId = await seedWorkspace(false);

    const proTrial = await billingApp(personalOrgId).request('/trial', { method: 'POST' });
    expect(proTrial.status).toBe(201);
    await expect(proTrial.json()).resolves.toMatchObject({
      productKey: 'docket_pro',
      name: PLAN_CATALOG.docket_pro.name,
      status: 'trialing',
    });

    const teamsTrial = await billingApp(sharedOrgId).request('/trial', { method: 'POST' });
    expect(teamsTrial.status).toBe(201);
    await expect(teamsTrial.json()).resolves.toMatchObject({
      productKey: 'docket_teams',
      name: PLAN_CATALOG.docket_teams.name,
      status: 'trialing',
    });

    await expect(resolveProductCapability(db, sharedOrgId, 'shared_work')).resolves.toEqual({
      kind: 'entitled',
      productKey: 'docket_teams',
      source: 'complimentary',
    });
    await expect(resolveProductCapability(db, personalOrgId, 'integrations')).resolves.toEqual({
      kind: 'entitled',
      productKey: 'docket_pro',
      source: 'complimentary',
    });
  });

  it('attaches 50% student coupon to personal Pro and 50% nonprofit coupon to shared Teams', async () => {
    const personalOrgId = await seedWorkspace(true);
    const sharedOrgId = await seedWorkspace(false);
    const gateway = getContainer().billing;

    const [studentAward] = await db
      .insert(billingDiscountAward)
      .values({
        organizationId: personalOrgId,
        programKey: 'student',
        percentOff: DISCOUNT_PROGRAMS.student.percentOff,
        status: 'scheduled',
        startsAt: new Date('2026-08-01T00:00:00.000Z'),
        endsAt: new Date('2030-08-01T00:00:00.000Z'),
        reviewAt: new Date('2029-08-01T00:00:00.000Z'),
        reason: 'Verified student',
      })
      .returning();
    const studentCoupon = await gateway.createDiscountCoupon({
      awardId: assertDefined(studentAward).id,
      name: 'Student discount',
      percentOff: DISCOUNT_PROGRAMS.student.percentOff,
      priceKey: DOCKET_PRO_MONTHLY_LOOKUP_KEY,
      idempotencyKey: `catalog-student:${assertDefined(studentAward).id}`,
    });
    await db
      .update(billingDiscountAward)
      .set({ providerCouponId: studentCoupon.id })
      .where(eq(billingDiscountAward.id, assertDefined(studentAward).id));

    const [nonprofitAward] = await db
      .insert(billingDiscountAward)
      .values({
        organizationId: sharedOrgId,
        programKey: 'nonprofit',
        percentOff: DISCOUNT_PROGRAMS.nonprofit.percentOff,
        status: 'scheduled',
        startsAt: new Date('2026-08-01T00:00:00.000Z'),
        endsAt: new Date('2030-08-01T00:00:00.000Z'),
        reviewAt: new Date('2029-08-01T00:00:00.000Z'),
        reason: 'Verified nonprofit',
      })
      .returning();
    const nonprofitCoupon = await gateway.createDiscountCoupon({
      awardId: assertDefined(nonprofitAward).id,
      name: 'Nonprofit discount',
      percentOff: DISCOUNT_PROGRAMS.nonprofit.percentOff,
      priceKey: DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
      idempotencyKey: `catalog-nonprofit:${assertDefined(nonprofitAward).id}`,
    });
    await db
      .update(billingDiscountAward)
      .set({ providerCouponId: nonprofitCoupon.id })
      .where(eq(billingDiscountAward.id, assertDefined(nonprofitAward).id));

    const createCheckout = vi.spyOn(gateway, 'createCheckoutSession');
    const proRes = await billingApp(personalOrgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(proRes.status).toBe(200);
    expect(createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        productKey: 'docket_pro',
        priceKey: DOCKET_PRO_MONTHLY_LOOKUP_KEY,
        couponId: studentCoupon.id,
      }),
    );

    const teamsRes = await billingApp(sharedOrgId).request('/checkout', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({}),
    });
    expect(teamsRes.status).toBe(200);
    expect(createCheckout).toHaveBeenCalledWith(
      expect.objectContaining({
        productKey: 'docket_teams',
        priceKey: DOCKET_TEAMS_MONTHLY_LOOKUP_KEY,
        couponId: nonprofitCoupon.id,
      }),
    );
    expect(DOCKET_PRO_MONTHLY_PRICE_CENTS).toBe(800);
    expect(DOCKET_TEAMS_BASE_MONTHLY_PRICE_CENTS).toBe(2900);
    createCheckout.mockRestore();
  });

  it('accepts configured trusted origins as checkout returnTo and rejects untrusted URLs', async () => {
    const { env } = await import('../../src/env');
    const previousTrusted = env.BETTER_AUTH_TRUSTED_ORIGINS;
    Reflect.set(
      env,
      'BETTER_AUTH_TRUSTED_ORIGINS',
      'https://app.clearthedocket.com,https://clearthedocket.com,https://athena.clearthedocket.com',
    );
    try {
      for (const returnTo of [
        'https://app.clearthedocket.com/today',
        'https://clearthedocket.com/pricing',
        'https://athena.clearthedocket.com/',
      ]) {
        const orgId = await seedWorkspace(true);
        const res = await billingApp(orgId).request('/checkout', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ returnTo }),
        });
        expect(res.status).toBe(200);
      }

      const rejectedOrgId = await seedWorkspace(true);
      const rejected = await billingApp(rejectedOrgId).request('/checkout', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ returnTo: 'https://untrusted.example/phish' }),
      });
      expect(rejected.status).toBe(422);
    } finally {
      Reflect.set(env, 'BETTER_AUTH_TRUSTED_ORIGINS', previousTrusted);
    }
  });
});
