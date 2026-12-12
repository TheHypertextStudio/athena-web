/**
 * Usernames on the People surfaces: the roster and a person's profile carry the verified handle of
 * the person's ATProto account, and nothing for anyone without one.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { appWithActor, getDb, seedBaseOrg } from '../support/routes-harness';
import type membersRouter from '../../src/routes/members';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let members!: typeof membersRouter;

beforeAll(async () => {
  schema = await getDb();
  members = (await import('../../src/routes/members')).default;
});

/** A member backed by a real account. */
async function seedMember(
  orgId: string,
  displayName: string,
): Promise<{ actorId: string; userId: string }> {
  const [user] = await schema.db
    .insert(schema.user)
    .values({ name: displayName, email: `${Math.random().toString(36).slice(2)}@e.test` })
    .returning({ id: schema.user.id });
  const userId = assertDefined(user).id;
  const [row] = await schema.db
    .insert(schema.actor)
    .values({ organizationId: orgId, kind: 'human', displayName, userId })
    .returning({ id: schema.actor.id });
  return { actorId: assertDefined(row).id, userId };
}

describe('people — usernames', () => {
  it("shows a member's verified ATProto handle in the roster and on their profile", async () => {
    const { orgId, humanActorId } = await seedBaseOrg(schema.db, schema);
    const ada = await seedMember(orgId, 'Ada Handle');
    const bo = await seedMember(orgId, 'Bo Plain');
    await schema.db
      .update(schema.user)
      .set({ did: 'did:plc:roster-ada' })
      .where(eq(schema.user.id, ada.userId));
    // Verified moments ago, so the routes read the cache instead of the network.
    await schema.db
      .insert(schema.atprotoHandle)
      .values({ did: 'did:plc:roster-ada', handle: 'ada.example.com', verifiedAt: new Date() });
    const w = appWithActor(members, orgId, ['manage'], humanActorId);

    const roster = (await (await w.request('/')).json()) as {
      items: { actorId: string; handle?: string | null }[];
    };
    const handles = Object.fromEntries(roster.items.map((item) => [item.actorId, item.handle]));
    expect(handles[ada.actorId]).toBe('ada.example.com');
    // A member without an ATProto account, and an account-less person, have no username.
    expect(handles[bo.actorId]).toBeNull();
    expect(handles[humanActorId]).toBeNull();

    const profile = (await (await w.request(`/${ada.actorId}/profile`)).json()) as {
      handle: string | null;
    };
    expect(profile.handle).toBe('ada.example.com');
    const accountless = (await (await w.request(`/${humanActorId}/profile`)).json()) as {
      handle: string | null;
    };
    expect(accountless.handle).toBeNull();
  });
});
