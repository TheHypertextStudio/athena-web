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

/** A resolver that knows a fixed set of DIDs and records what it was asked. */
function resolver(known: Record<string, string>) {
  return vi.fn((dids: readonly string[]) =>
    Promise.resolve(
      new Map(dids.filter((did) => did in known).map((did) => [did, assertDefined(known[did])])),
    ),
  );
}

async function seedPerson(email: string, did?: string): Promise<string> {
  const [u] = await schema.db
    .insert(schema.user)
    .values({ name: email, email })
    .returning({ id: schema.user.id });
  const userId = assertDefined(u).id;
  if (did) {
    await schema.db
      .insert(schema.account)
      .values({ userId, providerId: 'atproto', accountId: did });
  }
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
