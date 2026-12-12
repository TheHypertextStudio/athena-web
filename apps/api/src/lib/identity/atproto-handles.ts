/**
 * Usernames: the verified handle of each person's ATProto DID, and the server that holds it.
 *
 * @remarks
 * Docket stores only the DID, on the account itself (`user.did`). The handle and the server belong
 * to the person and can change at any time, so they are looked up, the handle verified both ways,
 * and cached per DID in `atproto_handle`.
 * A verified handle is trusted for a day. A DID with no verifiable handle is retried after an
 * hour, so a brief outage at someone's server does not hide their username for long, while a
 * handle that stops verifying disappears at the next refresh instead of lingering.
 *
 * See docs/engineering/specs/atproto-sign-in.md ("Usernames").
 */
import { resolveAccounts, type ResolvedAccount } from '@docket/atproto-auth';
import { actor, atprotoHandle, db, user } from '@docket/db';
import { eq, inArray, sql } from 'drizzle-orm';

import { enqueueSearchUpsert } from '../../search/write-through';

/** How long a verified handle is shown before it is checked again. */
export const HANDLE_TTL_MS = 24 * 60 * 60 * 1000;
/** How long "no verifiable handle" is believed before it is checked again. */
export const MISSING_HANDLE_TTL_MS = 60 * 60 * 1000;

/** Resolves DIDs to what their own documents confirm; a DID left out has neither part. */
export type HandleResolver = (dids: readonly string[]) => Promise<Map<string, ResolvedAccount>>;

/** A person's ATProto identity as their own profile shows it. */
export interface OwnAtprotoAccount {
  /** The account's DID. */
  readonly did: string;
  /** The verified handle, or null when it no longer resolves back to the DID. */
  readonly handle: string | null;
  /** The handle their DID document names, verified or not, so they always see their username. */
  readonly claimedHandle: string | null;
  /** The host they sign in at, or null when it cannot be read. */
  readonly server: string | null;
}

/** A cached lookup, as stored. */
interface CachedHandle {
  readonly handle: string | null;
  readonly server?: string | null;
  readonly claimedHandle?: string | null;
  readonly verifiedAt: Date;
}

/** Whether a cached lookup is too old to show. */
export function isStale(cached: CachedHandle | undefined, now: Date): boolean {
  if (!cached) return true;
  const ttl = cached.handle === null ? MISSING_HANDLE_TTL_MS : HANDLE_TTL_MS;
  return now.getTime() - cached.verifiedAt.getTime() >= ttl;
}

/**
 * Return the current, verified handle and server for each DID, refreshing stale cache rows.
 *
 * @param dids - ATProto DIDs.
 * @param resolve - The resolver; defaults to the shared network resolver.
 * @param now - The current time (tests pin it).
 * @returns A map from every requested DID to its cached handle and server, either possibly null.
 */
export async function accountsForDids(
  dids: readonly string[],
  resolve: HandleResolver = resolveAccounts,
  now: Date = new Date(),
): Promise<Map<string, ResolvedAccount>> {
  const unique = [...new Set(dids)];
  if (unique.length === 0) return new Map();
  const rows = await db.select().from(atprotoHandle).where(inArray(atprotoHandle.did, unique));
  const cache = new Map<string, CachedHandle>(rows.map((row) => [row.did, row] as const));
  const stale = unique.filter((did) => isStale(cache.get(did), now));
  if (stale.length > 0) {
    const fresh = await resolve(stale);
    const values = stale.map((did) => ({
      did,
      handle: fresh.get(did)?.handle ?? null,
      claimedHandle: fresh.get(did)?.claimedHandle ?? null,
      server: fresh.get(did)?.server ?? null,
      verifiedAt: now,
    }));
    const changed = values
      .filter((value) => (cache.get(value.did)?.handle ?? null) !== value.handle)
      .map((value) => value.did);
    await db
      .insert(atprotoHandle)
      .values(values)
      .onConflictDoUpdate({
        target: atprotoHandle.did,
        set: {
          handle: sql`excluded.handle`,
          server: sql`excluded.server`,
          claimedHandle: sql`excluded.claimed_handle`,
          verifiedAt: sql`excluded.verified_at`,
        },
      });
    for (const value of values) cache.set(value.did, value);
    if (changed.length > 0) await onHandlesChanged(changed);
  }
  return new Map(
    unique.map((did) => {
      const cached = cache.get(did);
      const found: ResolvedAccount = {
        handle: cached?.handle ?? null,
        claimedHandle: cached?.claimedHandle ?? null,
        server: cached?.server ?? null,
      };
      return [did, found] as const;
    }),
  );
}

/**
 * Return the current, verified handle for each DID, refreshing stale cache rows.
 *
 * @param dids - ATProto DIDs.
 * @param resolve - The resolver; defaults to the shared network resolver.
 * @param now - The current time (tests pin it).
 * @returns A map from DID to handle. DIDs without a verified handle are absent.
 */
export async function handlesForDids(
  dids: readonly string[],
  resolve?: HandleResolver,
  now?: Date,
): Promise<Map<string, string>> {
  const handles = new Map<string, string>();
  for (const [did, found] of await accountsForDids(dids, resolve, now)) {
    if (found.handle) handles.set(did, found.handle);
  }
  return handles;
}

/** The DID of each listed person who has one. */
async function didsForUsers(
  userIds: readonly (string | null | undefined)[],
): Promise<{ readonly userId: string; readonly did: string }[]> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string'))];
  if (ids.length === 0) return [];
  const rows = await db
    .select({ userId: user.id, did: user.did })
    .from(user)
    .where(inArray(user.id, ids));
  return rows.flatMap((row) => (row.did ? [{ userId: row.userId, did: row.did }] : []));
}

/**
 * The signed-in person's ATProto identity, for their own profile.
 *
 * @param userId - The person's user id.
 * @param resolve - The resolver; defaults to the shared network resolver.
 * @returns Their DID with its current handle and server, or null when the account has no DID.
 */
export async function ownAtprotoAccount(
  userId: string,
  resolve?: HandleResolver,
): Promise<OwnAtprotoAccount | null> {
  const [link] = await didsForUsers([userId]);
  if (!link) return null;
  const found = (await accountsForDids([link.did], resolve)).get(link.did);
  return {
    did: link.did,
    handle: found?.handle ?? null,
    claimedHandle: found?.claimedHandle ?? null,
    server: found?.server ?? null,
  };
}

/**
 * Return each person's username, keyed by user id.
 *
 * @param userIds - Better Auth user ids; nulls (account-less people) are skipped.
 * @param resolve - The resolver; defaults to the shared network resolver.
 * @returns A map from user id to verified handle. People without one are absent.
 */
export async function handlesForUsers(
  userIds: readonly (string | null | undefined)[],
  resolve?: HandleResolver,
): Promise<Map<string, string>> {
  const links = await didsForUsers(userIds);
  if (links.length === 0) return new Map();
  const byDid = await handlesForDids(
    links.map((link) => link.did),
    resolve,
  );
  const handles = new Map<string, string>();
  for (const link of links) {
    const handle = byDid.get(link.did);
    if (handle) handles.set(link.userId, handle);
  }
  return handles;
}

/**
 * Read people's usernames from the cache alone, without asking their servers.
 *
 * @remarks
 * For search projection, which runs in the background and must not fan out to the network. The
 * cache is filled by every read surface that shows usernames, and a change there re-projects the
 * person's member documents (see {@link onHandlesChanged}), so the index follows the cache.
 *
 * @param userIds - Better Auth user ids; nulls (account-less people) are skipped.
 * @returns A map from user id to cached verified handle. People without one are absent.
 */
export async function cachedHandlesForUsers(
  userIds: readonly (string | null | undefined)[],
): Promise<Map<string, string>> {
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string'))];
  if (ids.length === 0) return new Map();
  const rows = await db
    .select({ userId: user.id, handle: atprotoHandle.handle })
    .from(user)
    .innerJoin(atprotoHandle, eq(atprotoHandle.did, user.did))
    .where(inArray(user.id, ids));
  const handles = new Map<string, string>();
  for (const row of rows) if (row.handle) handles.set(row.userId, row.handle);
  return handles;
}

/**
 * Re-project the member search documents of everyone whose handle just changed.
 *
 * @remarks
 * Covers a first resolution after linking, a handle renamed on the person's server, and a handle
 * that stopped verifying. Mentions and search then match the new `@handle` and drop the old one.
 *
 * @param dids - DIDs whose cached handle changed.
 */
async function onHandlesChanged(dids: readonly string[]): Promise<void> {
  const rows = await db
    .select({ organizationId: actor.organizationId, actorId: actor.id })
    .from(user)
    .innerJoin(actor, eq(actor.userId, user.id))
    .where(inArray(user.did, [...dids]));
  for (const row of rows) await enqueueSearchUpsert(row.organizationId, 'actor', row.actorId);
}
