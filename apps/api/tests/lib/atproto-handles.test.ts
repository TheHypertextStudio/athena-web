import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type * as HandlesModule from '../../src/lib/identity/atproto-handles';
import { getDb } from '../support/routes-harness';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let handles!: typeof HandlesModule;

beforeAll(async () => {
  schema = await getDb();
  handles = await import('../../src/lib/identity/atproto-handles');
});

const NOW = new Date('2026-12-12T12:00:00Z');
const HOUR = 60 * 60 * 1000;

/** A resolver that knows a fixed set of DIDs, each on one server, and records what it was asked. */
function resolver(known: Record<string, string>) {
  return vi.fn((dids: readonly string[]) =>
    Promise.resolve(
      new Map(
        dids
          .filter((did) => did in known)
          .map((did) => {
            const handle = assertDefined(known[did]);
            return [did, { handle, claimedHandle: handle, server: 'pds.example.org' }];
          }),
      ),
    ),
  );
}

async function seedPerson(email: string, did?: string): Promise<string> {
  const [u] = await schema.db
    .insert(schema.user)
    .values({ name: email, email })
    .returning({ id: schema.user.id });
  const userId = assertDefined(u).id;
  if (did) await schema.db.update(schema.user).set({ did }).where(eq(schema.user.id, userId));
  return userId;
}

describe('isStale', () => {
  it('trusts a handle for a day and a missing handle for an hour', () => {
    const at = (ms: number) => new Date(NOW.getTime() - ms);
    expect(handles.isStale(undefined, NOW)).toBe(true);
    expect(handles.isStale({ handle: 'a.test', verifiedAt: at(23 * HOUR) }, NOW)).toBe(false);
    expect(handles.isStale({ handle: 'a.test', verifiedAt: at(24 * HOUR) }, NOW)).toBe(true);
    expect(handles.isStale({ handle: null, verifiedAt: at(HOUR - 1) }, NOW)).toBe(false);
    expect(handles.isStale({ handle: null, verifiedAt: at(HOUR) }, NOW)).toBe(true);
  });
});

describe('handlesForDids', () => {
  it('resolves unknown DIDs once and serves the cache after', async () => {
    const resolve = resolver({ 'did:plc:cache-a': 'a.example.com' });
    const first = await handles.handlesForDids(
      ['did:plc:cache-a', 'did:plc:cache-b', 'did:plc:cache-a'],
      resolve,
      NOW,
    );
    expect(first).toEqual(new Map([['did:plc:cache-a', 'a.example.com']]));
    expect(resolve).toHaveBeenCalledWith(['did:plc:cache-a', 'did:plc:cache-b']);

    const again = await handles.handlesForDids(
      ['did:plc:cache-a', 'did:plc:cache-b'],
      resolve,
      NOW,
    );
    expect(again).toEqual(first);
    expect(resolve).toHaveBeenCalledTimes(1);
  });

  it('drops a handle that stops verifying at the next refresh', async () => {
    await handles.handlesForDids(['did:plc:moved'], resolver({ 'did:plc:moved': 'old.test' }), NOW);
    const later = new Date(NOW.getTime() + 25 * HOUR);
    const after = await handles.handlesForDids(['did:plc:moved'], resolver({}), later);
    expect(after.size).toBe(0);
  });

  it('does nothing for no DIDs', async () => {
    const resolve = resolver({});
    expect(await handles.handlesForDids([], resolve, NOW)).toEqual(new Map());
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('handlesForUsers', () => {
  it("maps each person to their ATProto account's handle", async () => {
    const ada = await seedPerson('ada-handle@example.test', 'did:plc:ada-user');
    const bo = await seedPerson('bo-handle@example.test');
    const result = await handles.handlesForUsers(
      [ada, bo, null, undefined],
      resolver({ 'did:plc:ada-user': 'ada.example.com' }),
    );
    expect(result).toEqual(new Map([[ada, 'ada.example.com']]));
  });

  it('skips the lookup when nobody has an ATProto account', async () => {
    const bo = await seedPerson('bo-none@example.test');
    const resolve = resolver({});
    expect(await handles.handlesForUsers([bo], resolve)).toEqual(new Map());
    expect(await handles.handlesForUsers([null], resolve)).toEqual(new Map());
    expect(resolve).not.toHaveBeenCalled();
  });
});

describe('ownAtprotoAccount', () => {
  it("returns the account's DID with its handle and server, or null without a DID", async () => {
    const userId = await seedPerson('own-did@example.test', 'did:plc:own-did');
    expect(
      await handles.ownAtprotoAccount(userId, resolver({ 'did:plc:own-did': 'own.example.com' })),
    ).toEqual({
      did: 'did:plc:own-did',
      handle: 'own.example.com',
      claimedHandle: 'own.example.com',
      server: 'pds.example.org',
    });
    const plain = await seedPerson('own-none@example.test');
    expect(await handles.ownAtprotoAccount(plain, resolver({}))).toBeNull();
  });

  it('keeps the claimed handle and the server when the handle stops verifying', async () => {
    const userId = await seedPerson('own-broken@example.test', 'did:plc:own-broken');
    const broken = vi.fn(() =>
      Promise.resolve(
        new Map([
          [
            'did:plc:own-broken',
            { handle: null, claimedHandle: 'own.example.com', server: 'pds.example.org' },
          ],
        ]),
      ),
    );
    expect(await handles.ownAtprotoAccount(userId, broken)).toEqual({
      did: 'did:plc:own-broken',
      handle: null,
      claimedHandle: 'own.example.com',
      server: 'pds.example.org',
    });
    // Other people never see the unverified one.
    expect(await handles.handlesForUsers([userId])).toEqual(new Map());
  });
});

describe('usernames in search', () => {
  async function seedMember(
    email: string,
    did: string,
  ): Promise<{ actorId: string; orgId: string; userId: string }> {
    const userId = await seedPerson(email, did);
    const [org] = await schema.db
      .insert(schema.organization)
      .values({ name: `Org ${email}`, slug: `org-${Math.random().toString(36).slice(2, 10)}` })
      .returning({ id: schema.organization.id });
    const orgId = assertDefined(org).id;
    const [row] = await schema.db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: 'Grace Hopper', userId })
      .returning({ id: schema.actor.id });
    return { actorId: assertDefined(row).id, orgId, userId };
  }

  it('reads a cached handle without asking the network', async () => {
    const { userId } = await seedMember('grace-cache@example.test', 'did:plc:grace-cache');
    expect(await handles.cachedHandlesForUsers([userId])).toEqual(new Map());
    await handles.handlesForDids(
      ['did:plc:grace-cache'],
      resolver({ 'did:plc:grace-cache': 'grace.bsky.social' }),
      NOW,
    );
    expect(await handles.cachedHandlesForUsers([userId, null])).toEqual(
      new Map([[userId, 'grace.bsky.social']]),
    );
  });

  it("re-indexes a person's member documents when their handle changes, and only then", async () => {
    const { actorId, orgId } = await seedMember(
      'grace-reindex@example.test',
      'did:plc:grace-reindex',
    );
    const { getEntityWriteBus } = await import('../../src/events/entity-write-registry');
    const publish = vi.spyOn(getEntityWriteBus(), 'publish').mockResolvedValue(undefined);
    const known = resolver({ 'did:plc:grace-reindex': 'grace.bsky.social' });
    await handles.handlesForDids(['did:plc:grace-reindex'], known, NOW);
    expect(publish).toHaveBeenCalledWith({
      organizationId: orgId,
      sourceTable: 'actor',
      entityId: actorId,
      operation: 'upsert',
    });
    publish.mockClear();
    // A refresh that finds the same handle leaves the index alone.
    await handles.handlesForDids(
      ['did:plc:grace-reindex'],
      known,
      new Date(NOW.getTime() + 25 * HOUR),
    );
    expect(publish).not.toHaveBeenCalled();
    publish.mockRestore();
  });

  it('puts the @handle on the member search document', async () => {
    const { actorId, orgId, userId } = await seedMember(
      'grace-doc@example.test',
      'did:plc:grace-doc',
    );
    await handles.handlesForDids(
      ['did:plc:grace-doc'],
      resolver({ 'did:plc:grace-doc': 'grace.bsky.social' }),
      NOW,
    );
    const { projectSearchDocumentFromSource } = await import('../../src/search/registry');
    const doc = await projectSearchDocumentFromSource('actor', actorId);
    expect(doc?.organizationId).toBe(orgId);
    expect(doc?.userId).toBe(userId);
    expect(doc?.summary).toBe('@grace.bsky.social');
    expect(doc?.facet).toMatchObject({ handle: 'grace.bsky.social' });
  });
});
