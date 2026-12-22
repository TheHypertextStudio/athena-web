import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { getSession, resetAuthMocks } from '../support/auth-mock';
import {
  type InvitationSeed,
  type SeededInvitation,
  seedPeopleInvitation,
  seedPeopleUser,
  seedPeopleWorkspace,
} from '../support/people-fixtures';
import { composedV1App, fakeSession, getDb } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

afterEach(() => {
  resetAuthMocks();
});

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

describe('what an invitation says about itself', () => {
  it('shows who sent the invitation, what the workspace is for, and who is in it', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedPeopleWorkspace(schema);
    const invite = (seed: InvitationSeed = {}): Promise<SeededInvitation> =>
      seedPeopleInvitation(schema, {
        orgId,
        roleId: memberRoleId,
        invitedBy: ownerActorId,
        ...seed,
      });
    await db
      .update(schema.organization)
      .set({ purpose: 'Run the harbor', avatar: 'https://img.test/harbor.png' })
      .where(eq(schema.organization.id, orgId));
    await db
      .update(schema.actor)
      .set({ displayName: 'Maya Chen', avatar: 'https://img.test/maya.png' })
      .where(eq(schema.actor.id, ownerActorId));
    const person = async (
      displayName: string,
      values: Partial<typeof schema.actor.$inferInsert> = {},
    ): Promise<void> => {
      const user = await seedPeopleUser(schema, displayName);
      await db.insert(schema.actor).values({
        organizationId: orgId,
        kind: 'human',
        displayName,
        userId: user.id,
        createdAt: new Date(Date.now() + 60_000),
        ...values,
      });
    };
    for (const name of ['Theo', 'Ana', 'Raj', 'Lin', 'Sol']) await person(name);
    // None of these is someone the invitee would be joining.
    await person('Removed', { archivedAt: new Date() });
    await person('Suspended', { status: 'suspended' });
    await person('Contact', { userId: null });
    const { token } = await invite();
    const app = await composedV1App();
    const invitee = await seedPeopleUser(schema);
    getSession.mockResolvedValue(fakeSession(invitee.id, 'New', invitee.email));

    const preview = await body<{ people: { displayName: string }[] }>(
      await app.request(`/v1/invitations/${token}`),
    );
    expect(preview).toMatchObject({
      organizationPurpose: 'Run the harbor',
      organizationAvatar: 'https://img.test/harbor.png',
      invitedBy: { displayName: 'Maya Chen', avatar: 'https://img.test/maya.png' },
      peopleCount: 6,
    });
    expect(preview.people).toHaveLength(5);
    expect(preview.people[0]?.displayName).toBe('Maya Chen');
    const outsiders = ['Removed', 'Suspended', 'Contact'];
    expect(preview.people.filter((p) => outsiders.includes(p.displayName))).toEqual([]);
  });

  it('introduces an invitation without a session, and keeps the rest private', async () => {
    const { orgId, memberRoleId, ownerActorId } = await seedPeopleWorkspace(schema);
    const invite = (seed: InvitationSeed = {}): Promise<SeededInvitation> =>
      seedPeopleInvitation(schema, {
        orgId,
        roleId: memberRoleId,
        invitedBy: ownerActorId,
        ...seed,
      });
    const app = await composedV1App();
    getSession.mockResolvedValue(null);
    const { token } = await invite({
      email: 'private@e.com',
    });

    const res = await app.request(`/v1/invitations/${token}/introduction`);
    expect(res.status).toBe(200);
    const introduction = await body<Record<string, unknown>>(res);
    // A forwarded link must not reveal the invited address, the role, or the other members.
    expect(Object.keys(introduction).sort()).toEqual([
      'invitedBy',
      'organizationAvatar',
      'organizationId',
      'organizationName',
      'status',
    ]);
    expect(introduction['status']).toBe('pending');

    const expired = await invite({
      expiresAt: new Date(Date.now() - 1_000),
    });
    expect(
      await body(await app.request(`/v1/invitations/${expired.token}/introduction`)),
    ).toMatchObject({ status: 'expired' });
    expect((await app.request('/v1/invitations/nope/introduction')).status).toBe(404);
  });
});
