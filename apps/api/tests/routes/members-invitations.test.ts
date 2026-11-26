import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import {
  appWithActor,
  captureOutbox,
  composedV1App,
  fakeSession,
  getDb,
  grantDocketPro,
} from '../support/routes-harness';
import { getSession, resetAuthMocks } from '../support/auth-mock';
import { seedPeopleWorkspace, seedPeopleUser } from '../support/people-fixtures';
import { env } from '../../src/env';
import type membersRouter from '../../src/routes/members';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let members!: typeof membersRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  members = (await import('../../src/routes/members')).default;
});

afterEach(() => {
  resetAuthMocks();
});

const MISSING = '01ARZ3NDEKTSV4RRFFQ69G5FAV';
const J = { 'content-type': 'application/json' };
async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

const seedOrgWithOwner = (opts: { personal?: boolean } = {}) => seedPeopleWorkspace(schema, opts);
const seedUser = (name = 'New') => seedPeopleUser(schema, name);

/** Insert an invitation row; returns the row id + token. */
async function makeInvite(
  orgId: string,
  roleId: string,
  invitedBy: string,
  opts: { status?: 'pending' | 'accepted'; expiresAt?: Date; email?: string } = {},
): Promise<{ id: string; token: string }> {
  const token = `tok-${Math.random().toString(36).slice(2)}`;
  const [row] = await db
    .insert(schema.invitation)
    .values({
      organizationId: orgId,
      email: opts.email ?? `inv-${Math.random().toString(36).slice(2)}@e.com`,
      roleId,
      token,
      invitedBy,
      status: opts.status ?? 'pending',
      expiresAt: opts.expiresAt ?? new Date(Date.now() + 86_400_000),
    })
    .returning({ id: schema.invitation.id });
  return { id: assertDefined(row).id, token };
}

describe('members router — invitation flow', () => {
  it('POST /invitations creates a pending invite, returns inviteUrl, and emails the invitee; GET /invitations lists only pending ones', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);
    const outbox = await captureOutbox();
    const beforeMailCount = outbox.length;

    const created = await w.request('/invitations', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ email: 'new@e.com', roleId: memberRoleId, asGuest: true }),
    });
    expect(created.status).toBe(201);
    const inv = await body<{ id: string; status: string; asGuest: boolean; inviteUrl: string }>(
      created,
    );
    expect(inv.status).toBe('pending');
    expect(inv.asGuest).toBe(true);
    const expectedPrefix = `${env.WEB_URL.replace(/\/+$/, '')}/invitations/`;
    expect(inv.inviteUrl.startsWith(expectedPrefix)).toBe(true);
    expect(outbox).toHaveLength(beforeMailCount + 1);
    const mail = assertDefined(outbox.at(-1));
    expect(mail.to).toBe('new@e.com');
    expect(mail.text).toContain(inv.inviteUrl);
    expect(mail.html).toContain(inv.inviteUrl);

    // Seed an already-accepted invite that must NOT appear in the pending list.
    await makeInvite(orgId, memberRoleId, ownerActorId, { status: 'accepted' });

    const listed = await w.request('/invitations');
    expect(listed.status).toBe(200);
    const page = await body<{ items: { id: string; status: string }[] }>(listed);
    expect(page.items.length).toBeGreaterThanOrEqual(1);
    expect(page.items.every((i) => i.status === 'pending')).toBe(true);
    expect(page.items.some((i) => i.id === inv.id)).toBe(true);
  });

  it('POST /invitations enforces capability, personal-org, role, and email validation', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();

    // 403: view-only caller lacks `manage`.
    const v = appWithActor(members, orgId, ['view'], ownerActorId);
    expect(
      (await v.request('/invitations', { method: 'POST', headers: J, body: '{}' })).status,
    ).toBe(403);

    const w = appWithActor(members, orgId, ['manage'], ownerActorId);

    // 404: org context points at a missing org.
    const ghost = appWithActor(members, MISSING, ['manage'], ownerActorId);
    expect(
      (
        await ghost.request('/invitations', {
          method: 'POST',
          headers: J,
          body: JSON.stringify({ email: 'a@e.com', roleId: memberRoleId }),
        })
      ).status,
    ).toBe(404);

    // 404: role not found.
    expect(
      (
        await w.request('/invitations', {
          method: 'POST',
          headers: J,
          body: JSON.stringify({ email: 'b@e.com', roleId: MISSING }),
        })
      ).status,
    ).toBe(404);

    // 422: invalid email.
    expect(
      (
        await w.request('/invitations', {
          method: 'POST',
          headers: J,
          body: JSON.stringify({ email: 'nope', roleId: memberRoleId }),
        })
      ).status,
    ).toBe(422);

    // 409: cannot invite into a personal org.
    const personal = await seedOrgWithOwner({ personal: true });
    const pw = appWithActor(members, personal.orgId, ['manage'], personal.ownerActorId);
    expect(
      (
        await pw.request('/invitations', {
          method: 'POST',
          headers: J,
          body: JSON.stringify({ email: 'c@e.com', roleId: personal.memberRoleId }),
        })
      ).status,
    ).toBe(409);
  });

  it('attaches an invitation to an existing person without replacing their identity', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const user = await seedUser('Sam account');
    const [person] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Sam Rivera' })
      .returning();
    const personId = assertDefined(person).id;
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);
    const response = await w.request('/invitations', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ email: user.email, roleId: memberRoleId, personActorId: personId }),
    });
    expect(response.status).toBe(201);
    const [invite] = await db
      .select()
      .from(schema.invitation)
      .where(eq(schema.invitation.personActorId, personId));
    const accepting = appWithActor(
      members,
      orgId,
      ['view'],
      ownerActorId,
      fakeSession(user.id, 'Sam account', user.email),
    );
    const accepted = await accepting.request(`/invitations/${assertDefined(invite).token}/accept`, {
      method: 'POST',
    });
    expect(accepted.status).toBe(200);
    expect(await body(accepted)).toMatchObject({
      actorId: personId,
      displayName: 'Sam Rivera',
      userId: user.id,
      roleId: memberRoleId,
    });
  });

  it('GET /v1/invitations/:token and POST /v1/invitations/:token/acceptance work end-to-end for a signed-in non-member', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const user = await seedUser();
    const { id: invId, token } = await makeInvite(orgId, memberRoleId, ownerActorId, {
      email: 'invitee@e.com',
    });
    const app = await composedV1App();

    getSession.mockResolvedValue(fakeSession(user.id, 'New', user.email));
    const previewRes = await app.request(`/v1/invitations/${token}`);
    expect(previewRes.status).toBe(200);
    const preview = await body<{
      id: string;
      organizationId: string;
      organizationName: string;
      roleName: string;
      email: string;
      status: string;
    }>(previewRes);
    expect(preview.id).toBe(invId);
    expect(preview.organizationId).toBe(orgId);
    expect(preview.roleName).toBe('Member');
    expect(preview.email).toBe('invitee@e.com');
    expect(preview.status).toBe('pending');

    const res = await app.request(`/v1/invitations/${token}/acceptance`, { method: 'POST' });
    expect(res.status).toBe(200);
    const member = await body<{ actorId: string; userId: string; roleId: string }>(res);
    expect(member.userId).toBe(user.id);
    expect(member.roleId).toBe(memberRoleId);

    const actorRows = await db
      .select({ id: schema.actor.id })
      .from(schema.actor)
      .where(and(eq(schema.actor.organizationId, orgId), eq(schema.actor.userId, user.id)));
    expect(actorRows).toHaveLength(1);
    const invRows = await db
      .select({ status: schema.invitation.status })
      .from(schema.invitation)
      .where(eq(schema.invitation.id, invId));
    expect(assertDefined(invRows[0]).status).toBe('accepted');
  });

  it('POST /v1/orgs/:orgId/members/invitations/:token/accept works for a non-member before orgContextMiddleware', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const user = await seedUser('');
    const { id: invId, token } = await makeInvite(orgId, memberRoleId, ownerActorId);
    const app = await composedV1App();

    getSession.mockResolvedValue(fakeSession(user.id, '', user.email));
    const res = await app.request(`/v1/orgs/${orgId}/members/invitations/${token}/accept`, {
      method: 'POST',
    });
    expect(res.status).toBe(200);
    const member = await body<{
      actorId: string;
      userId: string;
      roleId: string;
      displayName: string;
    }>(res);
    expect(member.userId).toBe(user.id);
    expect(member.roleId).toBe(memberRoleId);
    expect(member.displayName).toBe(user.email);

    const invRows = await db
      .select({ status: schema.invitation.status })
      .from(schema.invitation)
      .where(eq(schema.invitation.id, invId));
    expect(assertDefined(invRows[0]).status).toBe('accepted');
  });

  it('invitation preview and acceptance reject unauthenticated, missing, non-pending, expired, and duplicate accepts', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const user = await seedUser();
    const app = await composedV1App();

    // 401: no session.
    getSession.mockResolvedValue(null);
    expect((await app.request('/v1/invitations/whatever')).status).toBe(401);
    expect(
      (await app.request('/v1/invitations/whatever/acceptance', { method: 'POST' })).status,
    ).toBe(401);
    expect(
      (
        await app.request(`/v1/orgs/${orgId}/members/invitations/whatever/accept`, {
          method: 'POST',
        })
      ).status,
    ).toBe(401);

    getSession.mockResolvedValue(fakeSession(user.id, 'New', user.email));

    // 404: no invitation for the token.
    expect((await app.request('/v1/invitations/nope')).status).toBe(404);
    expect((await app.request('/v1/invitations/nope/acceptance', { method: 'POST' })).status).toBe(
      404,
    );
    expect(
      (await app.request(`/v1/orgs/${orgId}/members/invitations/nope/accept`, { method: 'POST' }))
        .status,
    ).toBe(404);

    // 409: invitation not pending.
    const accepted = await makeInvite(orgId, memberRoleId, ownerActorId, { status: 'accepted' });
    expect(
      (await app.request(`/v1/invitations/${accepted.token}/acceptance`, { method: 'POST' }))
        .status,
    ).toBe(409);

    // Expired preview reports status='expired' and acceptance returns 409.
    const expired = await makeInvite(orgId, memberRoleId, ownerActorId, {
      expiresAt: new Date(Date.now() - 86_400_000),
    });
    const expiredPreview = await app.request(`/v1/invitations/${expired.token}`);
    expect(expiredPreview.status).toBe(200);
    expect((await body<{ status: string }>(expiredPreview)).status).toBe('expired');
    expect(
      (await app.request(`/v1/invitations/${expired.token}/acceptance`, { method: 'POST' })).status,
    ).toBe(409);

    // Success, then 409 when the same user accepts a second invite (already a member).
    const first = await makeInvite(orgId, memberRoleId, ownerActorId);
    expect(
      (await app.request(`/v1/invitations/${first.token}/acceptance`, { method: 'POST' })).status,
    ).toBe(200);
    const second = await makeInvite(orgId, memberRoleId, ownerActorId);
    expect(
      (await app.request(`/v1/invitations/${second.token}/acceptance`, { method: 'POST' })).status,
    ).toBe(409);
  });

  it('DELETE /invitations/:id revokes a pending invite; guards capability and missing/non-pending rows', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const { id } = await makeInvite(orgId, memberRoleId, ownerActorId);

    // 403: view-only caller.
    const v = appWithActor(members, orgId, ['view'], ownerActorId);
    expect((await v.request(`/invitations/${id}`, { method: 'DELETE' })).status).toBe(403);

    const w = appWithActor(members, orgId, ['manage'], ownerActorId);

    // Success.
    const res = await w.request(`/invitations/${id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect((await body<{ id: string; revoked: boolean }>(res)).revoked).toBe(true);
    const rows = await db
      .select({ status: schema.invitation.status })
      .from(schema.invitation)
      .where(eq(schema.invitation.id, id));
    expect(assertDefined(rows[0]).status).toBe('revoked');

    // 404: already revoked (no longer pending).
    expect((await w.request(`/invitations/${id}`, { method: 'DELETE' })).status).toBe(404);

    // 404: unknown id.
    expect((await w.request(`/invitations/${MISSING}`, { method: 'DELETE' })).status).toBe(404);
  });

  it('DELETE /invitations/:id is tenant-isolated (cannot revoke another org invite)', async () => {
    const a = await seedOrgWithOwner();
    const b = await seedOrgWithOwner();
    const { id } = await makeInvite(a.orgId, a.memberRoleId, a.ownerActorId);

    // Org B's manager cannot see/revoke org A's invitation.
    const w = appWithActor(members, b.orgId, ['manage'], b.ownerActorId);
    expect((await w.request(`/invitations/${id}`, { method: 'DELETE' })).status).toBe(404);

    // It is still pending in org A.
    const rows = await db
      .select({ status: schema.invitation.status })
      .from(schema.invitation)
      .where(eq(schema.invitation.id, id));
    expect(assertDefined(rows[0]).status).toBe('pending');
  });
});

describe('members router — member removal', () => {
  it('DELETE /:actorId removes a non-owner member', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedOrgWithOwner();
    const [member] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Bob', roleId: memberRoleId })
      .returning({ id: schema.actor.id });
    const memberId = assertDefined(member).id;

    const w = appWithActor(members, orgId, ['manage'], ownerActorId);
    const res = await w.request(`/${memberId}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    const out = await body<{ id: string; removed: boolean }>(res);
    expect(out.id).toBe(memberId);
    expect(out.removed).toBe(true);

    const rows = await db.select().from(schema.actor).where(eq(schema.actor.id, memberId));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      userId: null,
      roleId: null,
      status: 'suspended',
      archivedAt: expect.any(Date),
    });
  });

  it('DELETE /:actorId 403 without manage and 404 for unknown/non-human/cross-tenant actors', async () => {
    const { orgId, ownerActorId } = await seedOrgWithOwner();

    // 403: view-only caller.
    const v = appWithActor(members, orgId, ['view'], ownerActorId);
    expect((await v.request(`/${ownerActorId}`, { method: 'DELETE' })).status).toBe(403);

    const w = appWithActor(members, orgId, ['manage'], ownerActorId);

    // 404: unknown actor.
    expect((await w.request(`/${MISSING}`, { method: 'DELETE' })).status).toBe(404);

    // 404: a team (non-human) actor is not a member.
    const [squad] = await db
      .insert(schema.team)
      .values({ organizationId: orgId, name: 'Squad', key: 'SQD' })
      .returning({ id: schema.team.id });
    const [teamActor] = await db
      .insert(schema.actor)
      .values({
        organizationId: orgId,
        kind: 'team',
        displayName: 'Squad',
        teamId: assertDefined(squad).id,
      })
      .returning({ id: schema.actor.id });
    expect((await w.request(`/${assertDefined(teamActor).id}`, { method: 'DELETE' })).status).toBe(
      404,
    );

    // 404: a member of another org (tenant isolation).
    const other = await seedOrgWithOwner();
    const [foreign] = await db
      .insert(schema.actor)
      .values({
        organizationId: other.orgId,
        kind: 'human',
        displayName: 'Foreign',
        roleId: other.memberRoleId,
      })
      .returning({ id: schema.actor.id });
    expect((await w.request(`/${assertDefined(foreign).id}`, { method: 'DELETE' })).status).toBe(
      404,
    );
  });

  it('DELETE /:actorId removes a member in an org that has no owner role (guard is skipped)', async () => {
    // An org with no `owner` role at all: the last-owner guard short-circuits and
    // the member is removed regardless of role.
    const slug = `noowner-${Math.random().toString(36).slice(2, 10)}`;
    const [org] = await db
      .insert(schema.organization)
      .values({ name: slug, slug, lifecycleState: 'active' })
      .returning({ id: schema.organization.id });
    const orgId = assertDefined(org).id;
    await grantDocketPro(db, schema, orgId);
    const [member] = await db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Solo' })
      .returning({ id: schema.actor.id });

    const w = appWithActor(members, orgId, ['manage'], assertDefined(member).id);
    const res = await w.request(`/${assertDefined(member).id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);
    expect((await body<{ removed: boolean }>(res)).removed).toBe(true);
  });

  it('DELETE /:actorId 409 when removing the last active owner, but succeeds when another owner remains', async () => {
    const { orgId, ownerRoleId, ownerActorId } = await seedOrgWithOwner();

    // Sole owner: removal must be blocked.
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);
    expect((await w.request(`/${ownerActorId}`, { method: 'DELETE' })).status).toBe(409);

    // An accountless owner cannot satisfy the access invariant.
    await db.insert(schema.actor).values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Recorded owner',
      roleId: ownerRoleId,
    });
    expect((await w.request(`/${ownerActorId}`, { method: 'DELETE' })).status).toBe(409);
    const secondUser = await seedUser('Owner2');
    // An account-backed second owner makes removal safe.
    const [secondOwner] = await db
      .insert(schema.actor)
      .values({
        organizationId: orgId,
        kind: 'human',
        displayName: 'Owner2',
        roleId: ownerRoleId,
        userId: secondUser.id,
      })
      .returning({ id: schema.actor.id });
    const ok = await w.request(`/${ownerActorId}`, { method: 'DELETE' });
    expect(ok.status).toBe(200);
    expect((await body<{ removed: boolean }>(ok)).removed).toBe(true);

    // The second owner still satisfies the invariant.
    const remaining = await db
      .select({ id: schema.actor.id })
      .from(schema.actor)
      .where(and(eq(schema.actor.organizationId, orgId), eq(schema.actor.roleId, ownerRoleId)));
    expect(remaining.map((r) => r.id)).toContain(assertDefined(secondOwner).id);
  });
});
