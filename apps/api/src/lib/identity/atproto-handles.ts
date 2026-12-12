/**
 * Usernames: the verified handle of each person's linked ATProto account.
 *
 * @remarks
 * Docket stores only the DID. The handle belongs to the person's own server and can change at
 * any time, so it is looked up, verified both ways, and cached per DID in `atproto_handle`.
 * A verified handle is trusted for a day. A DID with no verifiable handle is retried after an
 * hour, so a brief outage at someone's server does not hide their username for long, while a
 * handle that stops verifying disappears at the next refresh instead of lingering.
 *
 * See docs/engineering/specs/atproto-sign-in.md ("Usernames").
 */
import { ATPROTO_PROVIDER_ID, resolveHandles } from '@docket/atproto-auth';
import { account, actor, atprotoHandle, db } from '@docket/db';
import { and, eq, inArray, sql } from 'drizzle-orm';

import { enqueueSearchUpsert } from '../../search/write-through';

/** How long a verified handle is shown before it is checked again. */
export const HANDLE_TTL_MS = 24 * 60 * 60 * 1000;
/** How long "no verifiable handle" is believed before it is checked again. */
export const MISSING_HANDLE_TTL_MS = 60 * 60 * 1000;

/** Resolves DIDs to verified handles; DIDs without one are absent from the result. */
export type HandleResolver = (dids: readonly string[]) => Promise<Map<string, string>>;

/** A cached lookup, as stored. */
interface CachedHandle {
  readonly handle: string | null;
  readonly verifiedAt: Date;
}

/** Whether a cached lookup is too old to show. */
export function isStale(cached: CachedHandle | undefined, now: Date): boolean {
  if (!cached) return true;
  const ttl = cached.handle === null ? MISSING_HANDLE_TTL_MS : HANDLE_TTL_MS;
  return now.getTime() - cached.verifiedAt.getTime() >= ttl;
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
  resolve: HandleResolver = resolveHandles,
  now: Date = new Date(),
): Promise<Map<string, string>> {
  const unique = [...new Set(dids)];
  if (unique.length === 0) return new Map();
  const rows = await db.select().from(atprotoHandle).where(inArray(atprotoHandle.did, unique));
  const cache = new Map(rows.map((row) => [row.did, row] as const));
  const stale = unique.filter((did) => isStale(cache.get(did), now));
  if (stale.length > 0) {
    const fresh = await resolve(stale);
    const values = stale.map((did) => ({ did, handle: fresh.get(did) ?? null, verifiedAt: now }));
    const changed = values
      .filter((value) => (cache.get(value.did)?.handle ?? null) !== value.handle)
      .map((value) => value.did);
    await db
      .insert(atprotoHandle)
      .values(values)
      .onConflictDoUpdate({
        target: atprotoHandle.did,
        set: { handle: sql`excluded.handle`, verifiedAt: sql`excluded.verified_at` },
      });
    for (const value of values) cache.set(value.did, value);
    if (changed.length > 0) await onHandlesChanged(changed);
  }
  const handles = new Map<string, string>();
  for (const did of unique) {
    const handle = cache.get(did)?.handle;
    if (handle) handles.set(did, handle);
  }
  return handles;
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
  const ids = [...new Set(userIds.filter((id): id is string => typeof id === 'string'))];
  if (ids.length === 0) return new Map();
  const links = await db
    .select({ userId: account.userId, did: account.accountId })
    .from(account)
    .where(and(eq(account.providerId, ATPROTO_PROVIDER_ID), inArray(account.userId, ids)));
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
    .select({ userId: account.userId, handle: atprotoHandle.handle })
    .from(account)
    .innerJoin(atprotoHandle, eq(atprotoHandle.did, account.accountId))
    .where(and(eq(account.providerId, ATPROTO_PROVIDER_ID), inArray(account.userId, ids)));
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
    .from(account)
    .innerJoin(actor, eq(actor.userId, account.userId))
    .where(and(eq(account.providerId, ATPROTO_PROVIDER_ID), inArray(account.accountId, [...dids])));
  for (const row of rows) await enqueueSearchUpsert(row.organizationId, 'actor', row.actorId);
}
