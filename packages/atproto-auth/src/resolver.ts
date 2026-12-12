/**
 * `@docket/atproto-auth` — a standalone identity resolver for showing handles outside sign-in.
 *
 * @remarks
 * Handles and servers can change at any time, so apps store the DID and look the rest up when they
 * show it.
 * This resolver needs no client key and no stores, so a read-only route can use it.
 */
import { createIdentityResolver, type IdentityResolver } from '@atproto-labs/identity-resolver';
import { AtprotoHandleResolverNode } from '@atproto/oauth-client-node';

import { type FetchLike, type ResolvedAccount, resolveVerifiedAccount } from './identity';

let shared: IdentityResolver | undefined;

/** The process-wide resolver, created on first use. */
export function atprotoIdentityResolver(): IdentityResolver {
  shared ??= createIdentityResolver({ handleResolver: new AtprotoHandleResolverNode() });
  return shared;
}

/**
 * Look up the current, verified handle and server for each DID.
 *
 * @param dids - Account DIDs.
 * @param resolver - Defaults to {@link atprotoIdentityResolver}.
 * @param fetchImpl - The fetch for each server's metadata; defaults to the global one.
 * @returns A map from every DID to what could be confirmed about it.
 */
export async function resolveAccounts(
  dids: readonly string[],
  resolver: IdentityResolver = atprotoIdentityResolver(),
  fetchImpl: FetchLike = fetch,
): Promise<Map<string, ResolvedAccount>> {
  const entries = await Promise.all(
    [...new Set(dids)].map(
      async (did) => [did, await resolveVerifiedAccount(resolver, did, fetchImpl)] as const,
    ),
  );
  return new Map(entries);
}
