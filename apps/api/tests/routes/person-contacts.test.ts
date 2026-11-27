/**
 * Contact details on people, and the duplicate suggestions they produce.
 *
 * @remarks
 * A workspace records email addresses and phone numbers for people it tracks, most of whom may
 * never sign in. These tests hold three lines: the details round-trip through create, read and
 * replace; guests never see them; and a shared value only ever *suggests* a duplicate, with the
 * merge itself left to explicit consolidation, which then keeps the union of both records.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import { appWithActor, getDb } from '../support/routes-harness';
import type membersRouter from '../../src/routes/members';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let members!: typeof membersRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  members = (await import('../../src/routes/members')).default;
});

const J = { 'content-type': 'application/json' };

interface Contact {
  kind: 'email' | 'phone';
  value: string;
  label: string | null;
}
interface Profile {
  actorId: string;
  title: string | null;
  affiliation: string | null;
  contacts: Contact[];
}
interface Match {
  actorId: string;
  displayName: string;
  hasAccount: boolean;
  kind: 'email' | 'phone';
  value: string;
}

/** Seed a shared workspace with an owner actor. */
async function seedOrg(): Promise<{ orgId: string; ownerActorId: string }> {
  const slug = `contacts-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  const orgId = assertDefined(org).id;
  const [ownerRole] = await db
    .insert(schema.role)
    .values({ organizationId: orgId, key: 'owner', name: 'Owner', capabilities: ['manage'] })
    .returning({ id: schema.role.id });
  const [owner] = await db
    .insert(schema.actor)
    .values({
      organizationId: orgId,
      kind: 'human',
      displayName: 'Mara Owner',
      roleId: assertDefined(ownerRole).id,
    })
    .returning({ id: schema.actor.id });
  return { orgId, ownerActorId: assertDefined(owner).id };
}

/** Seed an account-backed person whose sign-in address is `email`. */
async function seedAccountHolder(orgId: string, displayName: string, email: string) {
  const [user] = await db
    .insert(schema.user)
    .values({ name: displayName, email })
    .returning({ id: schema.user.id });
  const [row] = await db
    .insert(schema.actor)
    .values({ organizationId: orgId, kind: 'human', displayName, userId: assertDefined(user).id })
    .returning({ id: schema.actor.id });
  return assertDefined(row).id;
}

/** Create a person through the API as a manager and return the new actor id. */
async function createPerson(orgId: string, actorId: string, body: object): Promise<string> {
  const res = await appWithActor(members, orgId, ['manage'], actorId).request('/', {
    method: 'POST',
    headers: J,
    body: JSON.stringify(body),
  });
  expect(res.status).toBe(201);
  return ((await res.json()) as { actorId: string }).actorId;
}

/** A unique email address for one test. */
function uniqueEmail(name: string): string {
  return `${name}.${Math.random().toString(36).slice(2, 8)}@example.test`;
}

describe('person contact details', () => {
  it('lets a contributor record details at creation and normalizes duplicates away', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const w = appWithActor(members, orgId, ['contribute'], ownerActorId);
    const email = uniqueEmail('Dana');
    const created = await w.request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        displayName: 'Dana Vendor',
        title: 'Account manager',
        affiliation: 'Acme Catering',
        contacts: [
          { kind: 'email', value: email, label: 'work' },
          { kind: 'email', value: email.toUpperCase() },
          { kind: 'phone', value: '+1 (415) 555-0100' },
        ],
      }),
    });
    expect(created.status).toBe(201);
    const { actorId } = (await created.json()) as { actorId: string };

    const profile = (await (await w.request(`/${actorId}/profile`)).json()) as Profile;
    expect(profile.title).toBe('Account manager');
    expect(profile.affiliation).toBe('Acme Catering');
    expect(profile.contacts.map(({ kind, value, label }) => ({ kind, value, label }))).toEqual([
      { kind: 'email', value: email, label: 'work' },
      { kind: 'phone', value: '+1 (415) 555-0100', label: null },
    ]);
  });

  it('rejects an invalid phone number without creating the person', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const res = await appWithActor(members, orgId, ['contribute'], ownerActorId).request('/', {
      method: 'POST',
      headers: J,
      body: JSON.stringify({
        displayName: 'Nobody Created',
        contacts: [{ kind: 'phone', value: 'call me' }],
      }),
    });
    expect(res.status).toBe(422);
    const rows = await db
      .select({ id: schema.actor.id })
      .from(schema.actor)
      .where(eq(schema.actor.displayName, 'Nobody Created'));
    expect(rows).toEqual([]);
  });

  it('hides contact details from viewers who cannot contribute', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const actorId = await createPerson(orgId, ownerActorId, {
      displayName: 'Private Person',
      contacts: [{ kind: 'phone', value: '415 555 0199' }],
    });
    const guest = appWithActor(members, orgId, ['view'], ownerActorId);
    const profile = (await (await guest.request(`/${actorId}/profile`)).json()) as Profile;
    expect(profile.contacts).toEqual([]);
  });

  it('replaces the whole set on update and clears it with an empty list', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const actorId = await createPerson(orgId, ownerActorId, {
      displayName: 'Rae Contractor',
      contacts: [{ kind: 'phone', value: '415 555 0123' }],
    });
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);
    const email = uniqueEmail('rae');
    const replaced = await w.request(`/${actorId}/profile`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({
        affiliation: 'Studio Rae',
        contacts: [{ kind: 'email', value: email }],
      }),
    });
    expect(replaced.status).toBe(200);
    const after = (await replaced.json()) as Profile;
    expect(after.affiliation).toBe('Studio Rae');
    expect(after.contacts.map((c) => c.value)).toEqual([email]);

    const cleared = await w.request(`/${actorId}/profile`, {
      method: 'PATCH',
      headers: J,
      body: JSON.stringify({ contacts: [] }),
    });
    expect(((await cleared.json()) as Profile).contacts).toEqual([]);
  });
});

describe('duplicate suggestions', () => {
  it('finds recorded details and sign-in addresses, ignoring case and punctuation', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const email = uniqueEmail('sam');
    const accountless = await createPerson(orgId, ownerActorId, {
      displayName: 'Sam (volunteer)',
      contacts: [
        { kind: 'email', value: email },
        { kind: 'phone', value: '(415) 555-0142' },
      ],
    });
    const account = await seedAccountHolder(orgId, 'Sam Rivera', email);
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);

    const byEmail = await w.request(
      `/contact-matches?email=${encodeURIComponent(email.toUpperCase())}`,
    );
    expect(byEmail.status).toBe(200);
    const emailMatches = ((await byEmail.json()) as { matches: Match[] }).matches;
    expect(emailMatches.map((m) => [m.actorId, m.hasAccount])).toEqual([
      [account, true],
      [accountless, false],
    ]);

    const byPhone = await w.request(`/contact-matches?phone=${encodeURIComponent('415.555.0142')}`);
    const phoneMatches = ((await byPhone.json()) as { matches: Match[] }).matches;
    expect(phoneMatches.map((m) => m.actorId)).toEqual([accountless]);

    const duplicates = await w.request(`/${accountless}/possible-duplicates`);
    const suggested = ((await duplicates.json()) as { matches: Match[] }).matches;
    expect(suggested).toEqual([
      {
        actorId: account,
        displayName: 'Sam Rivera',
        hasAccount: true,
        kind: 'email',
        value: email,
      },
    ]);

    // A suggestion is only a suggestion: both records are still separate and active.
    const rows = await db
      .select({ id: schema.actor.id, archivedAt: schema.actor.archivedAt })
      .from(schema.actor)
      .where(eq(schema.actor.organizationId, orgId));
    expect(rows.filter((row) => row.archivedAt === null)).toHaveLength(3);
  });

  it('requires manage, since the answer reveals who holds an address', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const w = appWithActor(members, orgId, ['contribute'], ownerActorId);
    expect((await w.request('/contact-matches?email=a@example.test')).status).toBe(403);
  });

  it('keeps the union of contact details when two people are consolidated', async () => {
    const { orgId, ownerActorId } = await seedOrg();
    const shared = uniqueEmail('lee');
    const survivor = await createPerson(orgId, ownerActorId, {
      displayName: 'Lee Park',
      contacts: [{ kind: 'email', value: shared }],
    });
    const source = await createPerson(orgId, ownerActorId, {
      displayName: 'Lee P.',
      affiliation: 'Partner Org',
      contacts: [
        { kind: 'email', value: shared.toUpperCase() },
        { kind: 'phone', value: '415 555 0177' },
      ],
    });
    const w = appWithActor(members, orgId, ['manage'], ownerActorId);
    const preview = await w.request(`/${source}/consolidation-preview`, {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ survivorActorId: survivor }),
    });
    const { previewRevision } = (await preview.json()) as { previewRevision: string };
    const merged = await w.request(`/${source}/consolidate`, {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ survivorActorId: survivor, previewRevision }),
    });
    expect(merged.status).toBe(200);
    const profile = (await merged.json()) as Profile;
    expect(profile.affiliation).toBe('Partner Org');
    expect(profile.contacts.map((c) => [c.kind, c.value])).toEqual([
      ['email', shared],
      ['phone', '415 555 0177'],
    ]);
  });
});
