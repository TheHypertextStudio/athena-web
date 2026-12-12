/**
 * `@docket/atproto-auth` — who signed in: the verified DID, its verified handle, and hints.
 *
 * @remarks
 * Only the DID is an identity. The OAuth client has already checked that the token's subject is
 * served by the authorization server the person signed in at, so the DID is trustworthy. Every
 * other field is a hint for display or for prefilling a form:
 *
 * - The handle is re-resolved both ways (handle to DID and DID to handle) so a server cannot show a
 *   handle it does not own. A handle that fails the round trip is dropped.
 * - The email comes from the person's own server. A self-hosted server can claim any address and
 *   mark it confirmed, so an app must never sign anyone in, or link any account, because of it.
 * - The display name comes from the person's public profile record, when they have one.
 */
import type { IdentityResolver } from '@atproto-labs/identity-resolver';
import type { OAuthSession } from '@atproto/oauth-client-node';

/** The identity an ATProto sign-in produced. */
export interface AtprotoIdentity {
  /** The account's DID: the only stable, verified identifier. */
  readonly did: string;
  /** The handle, when it resolves back to the same DID. */
  readonly handle: string | null;
  /** The profile display name, when the account has one. */
  readonly displayName: string | null;
  /** The email the person's server reported. A hint only, never proof of ownership. */
  readonly emailHint: string | null;
  /** The scopes the person granted. */
  readonly scopes: readonly string[];
}

/** The handle value ATProto uses for "no valid handle". */
const HANDLE_INVALID = 'handle.invalid';

/** How long any single lookup may take before it is skipped. */
const LOOKUP_TIMEOUT_MS = 4000;

/** Read a JSON body from an authenticated XRPC call, or `null` on any failure. */
async function xrpcJson(session: OAuthSession, path: string): Promise<unknown> {
  try {
    const response = await session.fetchHandler(path, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    return await response.json();
  } catch {
    return null;
  }
}

/** Narrow an unknown value to a non-empty string. */
function stringField(source: unknown, key: string): string | null {
  if (typeof source !== 'object' || source === null) return null;
  const value = (source as Record<string, unknown>)[key];
  return typeof value === 'string' && value.trim() !== '' ? value.trim() : null;
}

/**
 * Resolve a DID's handle and confirm the handle points back at the DID.
 *
 * @param resolver - The identity resolver (the OAuth client's, or a standalone one).
 * @param did - The account DID.
 * @returns The verified handle, or `null` when there is none or it does not verify.
 */
export async function resolveVerifiedHandle(
  resolver: IdentityResolver,
  did: string,
): Promise<string | null> {
  try {
    const info = await resolver.resolve(did, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
    return info.did === did && info.handle !== HANDLE_INVALID ? info.handle : null;
  } catch {
    return null;
  }
}

/**
 * Read the identity behind a freshly exchanged session.
 *
 * @param session - The OAuth session the callback produced.
 * @param resolver - The resolver used to verify the handle.
 * @returns The DID plus best-effort hints. Never throws for a missing hint.
 */
export async function readIdentity(
  session: OAuthSession,
  resolver: IdentityResolver,
): Promise<AtprotoIdentity> {
  const did = session.did;
  const [account, profile, handle, tokenInfo] = await Promise.all([
    xrpcJson(session, '/xrpc/com.atproto.server.getSession'),
    xrpcJson(
      session,
      `/xrpc/com.atproto.repo.getRecord?repo=${encodeURIComponent(did)}&collection=app.bsky.actor.profile&rkey=self`,
    ),
    resolveVerifiedHandle(resolver, did),
    session.getTokenInfo(false).catch(() => null),
  ]);
  const record =
    typeof profile === 'object' && profile !== null
      ? (profile as Record<string, unknown>)['value']
      : null;
  return {
    did,
    handle,
    displayName: stringField(record, 'displayName'),
    emailHint: stringField(account, 'email')?.toLowerCase() ?? null,
    scopes: tokenInfo?.scope.split(' ').filter(Boolean) ?? [],
  };
}
