import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { appWithActor, getDb } from '../support/routes-harness';
import type grantsRouter from '../../src/routes/grants';
import type membersRouter from '../../src/routes/members';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let grants!: typeof grantsRouter;
let members!: typeof membersRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  grants = (await import('../../src/routes/grants')).default;
  members = (await import('../../src/routes/members')).default;
});

const MISSING = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const J = { 'content-type': 'application/json' };
async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

/** Seed a non-personal org with an owner role + actor; returns ids. */
async function seedOrgWithOwner(opts: { personal?: boolean } = {}) {
  const slug = `c-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active', isPersonal: opts.personal ?? false })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;
  const [ownerRole] = await db
    .insert(schema.role)
    .values({
      organizationId: orgId,
      key: 'owner',
      name: 'Owner',
      isSystem: true,
      capabilities: ['manage'],
    })
    .returning({ id: schema.role.id });
  const [memberRole] = await db
    .insert(schema.role)
    .values({
      organizationId: orgId,
      key: 'member',
      name: 'Member',
      isSystem: true,
      capabilities: ['view'],
    })
    .returning({ id: schema.role.id });
  const [ownerUser] = await db
    .insert(schema.user)
    .values({ name: 'Owner', email: `${slug}@example.test` })
    .returning({ id: schema.user.id });
  const [owner] = await db
    .insert(schema.actor)
    .values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Owner',
      userId: assertDefined(ownerUser).id,
      roleId: assertDefined(ownerRole).id,
    })
    .returning({ id: schema.actor.id });
  return {
    orgId,
    ownerRoleId: assertDefined(ownerRole).id,
    memberRoleId: assertDefined(memberRole).id,
    ownerActorId: assertDefined(owner).id,
  };
}

describe('grants router', () => {
  it('list + upsert (allow-only) + update-on-conflict + delete + 403/404', async () => {
    const { orgId, ownerActorId } = await seedOrgWithOwner();
    const w = appWithActor(grants, orgId, ['manage'], ownerActorId);

    expect((await body<{ items: unknown[] }>(await w.request('/'))).items).toHaveLength(0);

    const upsert = await w.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        subjectKind: 'actor',
        subjectId: ownerActorId,
        resourceKind: 'project',
        resourceId: MISSING,
        capabilities: ['view', 'contribute'],
        cascades: true,
        visibilityOverride: 'private',
        visibility: 'private',
        expiresAt: '2030-01-01T00:00:00.000Z',
      }),
    });
    // A tuple that did not exist yet: created, so 201. Deliberately no `Location` — a grant is
    // listed and deleted by id but never read on its own, so the derived `/grants/{id}` would
    // answer 405 to a client that followed it.
    expect(upsert.status).toBe(201);
    expect(upsert.headers.get('location')).toBeNull();

    // Upsert again with the same unique key → onConflictDoUpdate branch.
    const upsert2 = await w.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        subjectKind: 'actor',
        subjectId: ownerActorId,
        resourceKind: 'project',
        resourceId: MISSING,
        capabilities: ['view'],
      }),
    });
    // Same tuple: overwritten rather than created, so 200 — a retry must not be told it made
    // something new.
    expect(upsert2.status).toBe(200);
    const grantId = (await body<{ id: string }>(upsert2)).id;

    expect((await body<{ items: unknown[] }>(await w.request('/'))).items).toHaveLength(1);

    expect((await w.request(`/${grantId}`, { method: 'DELETE' })).status).toBe(200);
    expect((await w.request(`/${MISSING}`, { method: 'DELETE' })).status).toBe(404);

    const v = appWithActor(grants, orgId, ['view']);
    expect((await v.request('/', { method: 'POST', headers: J, body: '{}' })).status).toBe(403);
    expect((await v.request(`/${grantId}`, { method: 'DELETE' })).status).toBe(403);
  });

  it('403s on the capability guard for a contribute-only writer', async () => {
    const { orgId, ownerActorId } = await seedOrgWithOwner();
    // Writer holds only `contribute` but the write requires `manage` → 403 at the guard.
    const w = appWithActor(grants, orgId, ['contribute'], ownerActorId);
    const res = await w.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        subjectKind: 'actor',
        subjectId: ownerActorId,
        resourceKind: 'project',
        resourceId: MISSING,
        capabilities: ['view'],
      }),
    });
    expect(res.status).toBe(403);
  });

  it('upserts an empty-capability grant (maxCapability defaults to view)', async () => {
    const { orgId, ownerActorId } = await seedOrgWithOwner();
    const w = appWithActor(grants, orgId, ['manage'], ownerActorId);
    const res = await w.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        subjectKind: 'role',
        subjectId: ownerActorId,
        resourceKind: 'organization',
        resourceId: orgId,
        capabilities: [],
      }),
    });
    expect(res.status).toBe(201);
  });
});

describe('members router', () => {
  it('lists human members', async () => {
    const { orgId, ownerActorId } = await seedOrgWithOwner();
    const w = appWithActor(members, orgId, ['view'], ownerActorId);
    const res = await w.request('/');
    expect(res.status).toBe(200);
    expect((await body<{ items: unknown[] }>(res)).items.length).toBeGreaterThanOrEqual(1);
  });

  it('patch: plain update + target-not-found + last-owner-guard conflict + downgrade allowed', async () => {
    const { orgId, ownerRoleId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);

    // A plain (non-owner) member to update.
    const [m] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'M', roleId: memberRoleId })
      .returning({ id: schema.actor.id });
    const memberActorId = assertDefined(m).id;

    const patched = await w.request(`/${memberActorId}`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ status: 'suspended' }),
    });
    expect(patched.status).toBe(200);

    // Target not found.
    expect(
      (
        await w.request(`/${MISSING}`, {
          method: 'PATCH',
          headers: J,
          body: JSON.stringify({ status: 'active' }),
        })
      ).status,
    ).toBe(404);

    // Last-owner guard: suspending the only owner → 409.
    expect(
      (
        await w.request(`/${ownerActorId}`, {
          method: 'PATCH',
          headers: J,
          body: JSON.stringify({ status: 'suspended' }),
        })
      ).status,
    ).toBe(409);

    // Downgrade the only owner's role → also 409.
    expect(
      (
        await w.request(`/${ownerActorId}`, {
          method: 'PATCH',
          headers: J,
          body: JSON.stringify({ roleId: memberRoleId }),
        })
      ).status,
    ).toBe(409);

    // With a SECOND active owner, downgrading the first owner is allowed.
    const [secondUser] = await db
      .insert(schema.user)
      .values({ name: 'Owner2', email: `${orgId}-second@example.test` })
      .returning({ id: schema.user.id });
    await db.insert(schema.actor).values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Owner2',
      userId: assertDefined(secondUser).id,
      roleId: ownerRoleId,
      status: 'active',
    });
    const ok = await w.request(`/${ownerActorId}`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ roleId: memberRoleId }),
    });
    expect(ok.status).toBe(200);
  });

  it("patch: rejects setting a member's roleId to a role in another org (404, no mutation)", async () => {
    // `actor.roleId → role.id` is a bare global FK with no org constraint, and org-context
    // resolves capabilities from the joined role — so a cross-org roleId would silently
    // confer ANOTHER org's role capabilities (tenant break + privilege escalation). The
    // PATCH must reject an out-of-org role 404 before persisting.
    const a = await seedOrgWithOwner();
    const b = await seedOrgWithOwner();
    const w = appWithActor(members, a.orgId, ['manage'], a.ownerActorId);

    const [m] = await db
      .insert(schema.actor)
      .values({ organizationId: a.orgId, kind: 'human', displayName: 'M', roleId: a.memberRoleId })
      .returning({ id: schema.actor.id });

    const res = await w.request(`/${assertDefined(m).id}`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ roleId: b.memberRoleId }),
    });
    expect(res.status).toBe(404);
    expect((await body<{ code: string }>(res)).code).toBe('not_found');

    // The member still carries org A's original role — never re-pointed at org B's.
    const [row] = await db
      .select({ roleId: schema.actor.roleId })
      .from(schema.actor)
      .where(eq(schema.actor.id, assertDefined(m).id));
    expect(assertDefined(row).roleId).toBe(a.memberRoleId);
  });

  it('patch: when the org has no owner role, the guard is skipped', async () => {
    // Seed an org without an owner role so ownerRoleId resolves to null.
    const slug = `noowner-${Math.random().toString(36).slice(2, 10)}`;
    const [org] = await db
      .insert(schema.organization)
      .values({ name: slug, slug, lifecycleState: 'active' })
      .returning({ id: schema.organization.id });
    const orgId = assertDefined(org).id;
    const [actorRow] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'X' })
      .returning({ id: schema.actor.id });
    const w = appWithActor(members, orgId, ['manage'], assertDefined(actorRow).id);
    const res = await w.request(`/${assertDefined(actorRow).id}`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ status: 'suspended' }),
    });
    expect(res.status).toBe(200);
    const updated = await db
      .select({ status: schema.actor.status })
      .from(schema.actor)
      .where(eq(schema.actor.id, assertDefined(actorRow).id))
      .limit(1);
    expect(updated[0]?.status).toBe('suspended');
  });
});
