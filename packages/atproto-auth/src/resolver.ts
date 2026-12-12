/**
 * `@docket/atproto-auth` — a standalone identity resolver for showing handles outside sign-in.
 *
 * @remarks
 * Handles can change at any time, so apps store the DID and look the handle up when they show it.
 * This resolver needs no client key and no stores, so a read-only route can use it.
 */
import { createIdentityResolver, type IdentityResolver } from '@atproto-labs/identity-resolver';
import { AtprotoHandleResolverNode } from '@atproto/oauth-client-node';

import { resolveVerifiedHandle } from './identity';

let shared: IdentityResolver | undefined;

/** The process-wide resolver, created on first use. */
export function atprotoIdentityResolver(): IdentityResolver {
  shared ??= createIdentityResolver({ handleResolver: new AtprotoHandleResolverNode() });
  return shared;
}

/**
 * Look up the current, verified handle for each DID.
 *
 * @param dids - Account DIDs.
 * @param resolver - Defaults to {@link atprotoIdentityResolver}.
 * @returns A map from DID to handle; DIDs whose handle does not verify are absent.
 */
export async function resolveHandles(
  dids: readonly string[],
  resolver: IdentityResolver = atprotoIdentityResolver(),
): Promise<Map<string, string>> {
  const entries = await Promise.all(
    [...new Set(dids)].map(
      async (did) => [did, await resolveVerifiedHandle(resolver, did)] as const,
    ),
  );
  return new Map(entries.filter((entry): entry is readonly [string, string] => entry[1] !== null));
}
