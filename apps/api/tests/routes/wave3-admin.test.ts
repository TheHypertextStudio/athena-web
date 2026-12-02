import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it } from 'vitest';

import { IMPERSONATION_COOKIE } from '../../src/auth/impersonation';
import { onError } from '../../src/error';
import { getSession, resetAuthMocks } from '../support/auth-mock';
import { appWithSession, fakeSession, getDb, seedUserWithHub } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let v1App!: unknown;
let adminRouter!: unknown;
let prodSessionMiddleware!: unknown;

let seq = 0;
function uniq(): string {
  seq += 1;
  return `${Date.now().toString(36)}-${seq}`;
}

function buildCombinedApp(): Hono {
  const root = new Hono();
  root.use('*', prodSessionMiddleware as never);
  root.route('/', v1App as never);
  root.route('/admin', adminRouter as never);
  root.onError(onError);
  return root;
}

function extractCookieValue(setCookieHeader: string | null, name: string): string | null {
  if (!setCookieHeader) return null;
  const match = new RegExp(`${name}=([^;]+)`).exec(setCookieHeader);
  return match?.[1] ?? null;
}

async function makeStaffUser(role: 'support' | 'finance' | 'superadmin' = 'support') {
  const suffix = uniq();
  const [created] = await db
    .insert(schema.user)
    .values({
      name: `Staff ${suffix}`,
      email: `staff-${suffix}@example.com`,
    })
    .returning();
  const operatorUser = assertDefined(created);
  const [staffRow] = await db
    .insert(schema.staffUser)
    .values({ userId: operatorUser.id, role })
    .returning();
  return { user: operatorUser, staff: assertDefined(staffRow) };
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  const mod = await import('../../src/app');
  const sm = await import('../../src/auth/session-middleware');
  v1App = mod.app;
  adminRouter = mod.adminRouter;
  prodSessionMiddleware = sm.sessionMiddleware;
});

describe('Wave 3 admin & impersonation routes', () => {
  it('sets impersonation cookie, swaps /v1 session identity while keeping /admin as operator, and clears on exit', async () => {
    resetAuthMocks();
    const { user: operatorUser, staff } = await makeStaffUser('support');
    const targetName = `Target-${uniq()}`;
    const targetUserId = await seedUserWithHub(db, schema, targetName);
    const [targetOrg] = await db
      .insert(schema.organization)
      .values({
        name: `Target Org ${targetName}`,
        slug: `target-${uniq()}`,
        lifecycleState: 'active',
      })
      .returning({ id: schema.organization.id });
    const targetOrgId = assertDefined(targetOrg).id;
    await db.insert(schema.actor).values({
      organizationId: targetOrgId,
      userId: targetUserId,
      kind: 'human',
      displayName: targetName,
      status: 'active',
    });

    getSession.mockImplementation(async () => ({
      user: { id: operatorUser.id, name: operatorUser.name, email: operatorUser.email },
      session: { id: 'sess-op', userId: operatorUser.id },
    }));

    const app = buildCombinedApp();

    const startRes = await app.request('/admin/impersonations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUserId,
        reason: 'Investigating missing calendar sync',
        ttlMinutes: 30,
      }),
    });
    expect(startRes.status).toBe(201);
    const started = (await startRes.json()) as { id: string; targetUserId: string };
    expect(started.targetUserId).toBe(targetUserId);

    const cookieVal = extractCookieValue(startRes.headers.get('set-cookie'), IMPERSONATION_COOKIE);
    expect(cookieVal).toBe(started.id);
    const cookieHeader = `${IMPERSONATION_COOKIE}=${cookieVal}`;

    const currentRes = await app.request('/admin/impersonations/current', {
      headers: { Cookie: cookieHeader },
    });
    expect(currentRes.status).toBe(200);
    expect(await currentRes.json()).toMatchObject({
      active: { id: started.id, targetUserId },
    });

    const v1Orgs = await app.request('/v1/orgs', {
      headers: { Cookie: cookieHeader },
    });
    expect(v1Orgs.status).toBe(200);
    const orgsBody = (await v1Orgs.json()) as { items: { id: string }[] };
    expect(orgsBody.items.some((org) => org.id === targetOrgId)).toBe(true);

    // Account-security routes re-read authoritative sessions and stay bound to the operator.
    const v1Profile = await app.request('/v1/me/account/profile', {
      headers: { Cookie: cookieHeader },
    });
    expect(v1Profile.status).toBe(200);
    expect(await v1Profile.json()).toMatchObject({
      email: operatorUser.email,
    });

    const v1Imp = await app.request('/v1/me/impersonation', { headers: { Cookie: cookieHeader } });
    expect(v1Imp.status).toBe(200);
    expect(await v1Imp.json()).toMatchObject({
      active: { id: started.id, targetUserId },
    });

    const adminSession = await app.request('/admin/session', {
      headers: { Cookie: cookieHeader },
    });
    expect(adminSession.status).toBe(200);
    expect(await adminSession.json()).toMatchObject({
      userId: operatorUser.id,
      role: 'support',
      staffUserId: staff.id,
    });

    const exitRes = await app.request('/v1/me/impersonation', {
      method: 'DELETE',
      headers: { Cookie: cookieHeader },
    });
    expect(exitRes.status).toBe(200);
    expect(await exitRes.json()).toEqual({ active: null });
    expect(exitRes.headers.get('set-cookie')).toContain(`${IMPERSONATION_COOKIE}=;`);

    const v1OrgsAfterExit = await app.request('/v1/orgs', {
      headers: { Cookie: cookieHeader },
    });
    expect(v1OrgsAfterExit.status).toBe(200);
    const orgsAfterExitBody = (await v1OrgsAfterExit.json()) as { items: { id: string }[] };
    expect(orgsAfterExitBody.items.some((org) => org.id === targetOrgId)).toBe(false);

    const currentAfterExit = await app.request('/admin/impersonations/current');
    expect(currentAfterExit.status).toBe(200);
    expect(await currentAfterExit.json()).toEqual({ active: null });
  });

  it('invalidates active product impersonation if operator staff access is revoked', async () => {
    resetAuthMocks();
    const { user: operatorUser, staff } = await makeStaffUser('support');
    const targetUserId = await seedUserWithHub(db, schema, `TargetRevoke-${uniq()}`);
    const [targetOrg] = await db
      .insert(schema.organization)
      .values({ name: `Revoke Org ${uniq()}`, slug: `revoke-${uniq()}`, lifecycleState: 'active' })
      .returning({ id: schema.organization.id });
    const targetOrgId = assertDefined(targetOrg).id;
    await db.insert(schema.actor).values({
      organizationId: targetOrgId,
      userId: targetUserId,
      kind: 'human',
      displayName: 'Target Revoke',
      status: 'active',
    });
    getSession.mockImplementation(async () => ({
      user: { id: operatorUser.id, name: operatorUser.name, email: operatorUser.email },
      session: { id: 'sess-op-2', userId: operatorUser.id },
    }));

    const app = buildCombinedApp();
    const startRes = await app.request('/admin/impersonations', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        targetUserId,
        reason: 'Audit revoke behavior',
        ttlMinutes: 15,
      }),
    });
    const started = (await startRes.json()) as { id: string };
    const cookieHeader = `${IMPERSONATION_COOKIE}=${started.id}`;

    await db.delete(schema.staffUser).where(eq(schema.staffUser.id, staff.id));

    const v1Imp = await app.request('/v1/me/impersonation', { headers: { Cookie: cookieHeader } });
    expect(v1Imp.status).toBe(200);
    expect(await v1Imp.json()).toEqual({ active: null });
    expect(v1Imp.headers.get('set-cookie')).toContain(`${IMPERSONATION_COOKIE}=;`);

    const v1OrgsAfterRevoke = await app.request('/v1/orgs', {
      headers: { Cookie: cookieHeader },
    });
    expect(v1OrgsAfterRevoke.status).toBe(200);
    const revBody = (await v1OrgsAfterRevoke.json()) as { items: { id: string }[] };
    expect(revBody.items.some((org) => org.id === targetOrgId)).toBe(false);
  });

  it('lists placed and released retention holds newest first and 404s missing orgs', async () => {
    const { user: operatorUser } = await makeStaffUser('support');
    const u = uniq();
    const [orgRow] = await db
      .insert(schema.organization)
      .values({ name: `Holds Org ${u}`, slug: `holds-org-${u}`, lifecycleState: 'active' })
      .returning();
    const org = assertDefined(orgRow);
    const app = appWithSession(adminRouter, fakeSession(operatorUser.id));

    const place1 = await app.request(`/orgs/${org.id}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'First legal hold' }),
    });
    expect(place1.status).toBe(201);
    const hold1 = (await place1.json()) as { id: string };

    const place2 = await app.request(`/orgs/${org.id}/holds`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ reason: 'Second billing investigation' }),
    });
    expect(place2.status).toBe(201);
    const hold2 = (await place2.json()) as { id: string };

    const release1 = await app.request(`/orgs/${org.id}/holds/${hold1.id}`, {
      method: 'DELETE',
    });
    expect(release1.status).toBe(200);

    const listRes = await app.request(`/orgs/${org.id}/holds`);
    expect(listRes.status).toBe(200);
    const listBody = (await listRes.json()) as {
      items: { id: string; reason: string; releasedAt: string | null }[];
    };
    expect(listBody.items.map((h) => h.id)).toEqual([hold2.id, hold1.id]);
    expect(listBody.items[0]?.releasedAt).toBeNull();
    expect(listBody.items[1]?.releasedAt).not.toBeNull();

    const missing = await app.request('/orgs/org-does-not-exist/holds');
    expect(missing.status).toBe(404);
  });

  it('returns pending notifications, pending discounts, and stuck sessions (including personal Athena) from /admin/approvals', async () => {
    const { user: operatorUser } = await makeStaffUser('support');
    const u = uniq();
    const [orgRow] = await db
      .insert(schema.organization)
      .values({ name: `Approvals Org ${u}`, slug: `approvals-${u}`, lifecycleState: 'active' })
      .returning();
    const org = assertDefined(orgRow);

    const recipientId = await seedUserWithHub(db, schema, `Recipient-${u}`);
    const [intentRow] = await db
      .insert(schema.notificationIntent)
      .values({
        senderType: 'staff',
        category: 'service_announcement',
        priority: 'normal',
        audience: { type: 'user', userId: recipientId },
        channels: ['email'],
        subject: `Maintenance ${u}`,
        body: { text: 'Planned downtime window.' },
        replyPolicy: 'none',
        status: 'draft',
        createdBy: operatorUser.id,
      })
      .returning();
    const intent = assertDefined(intentRow);

    const [discountRow] = await db
      .insert(schema.billingDiscountApplication)
      .values({
        organizationId: org.id,
        applicantUserId: operatorUser.id,
        programKey: 'student',
        status: 'submitted',
      })
      .returning();
    const discount = assertDefined(discountRow);

    const [stuckPersonal] = await db
      .insert(schema.agentSession)
      .values({
        organizationId: null,
        executorKind: 'athena',
        ownerUserId: operatorUser.id,
        trigger: 'delegation',
        kind: 'job',
        status: 'awaiting_approval',
      })
      .returning();
    const stuckSession = assertDefined(stuckPersonal);

    const app = appWithSession(adminRouter, fakeSession(operatorUser.id));
    const res = await app.request('/approvals');
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      pendingNotifications: { id: string; subject: string }[];
      pendingDiscounts: { id: string; organizationId: string }[];
      stuckSessions: {
        id: string;
        organizationId: string | null;
        organizationName: string | null;
      }[];
    };

    expect(body.pendingNotifications.some((n) => n.id === intent.id)).toBe(true);
    expect(
      body.pendingDiscounts.some((d) => d.id === discount.id && d.organizationId === org.id),
    ).toBe(true);
    const matchedStuck = body.stuckSessions.find((s) => s.id === stuckSession.id);
    expect(matchedStuck).toMatchObject({
      id: stuckSession.id,
      organizationId: null,
      organizationName: null,
    });
  });
});
