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

/** What a DID's own documents say about it, each part verified or absent. */
export interface ResolvedAccount {
  /** The handle, when it resolves back to the same DID. */
  readonly handle: string | null;
  /**
   * The handle the DID document names, verified or not. Only the account's owner sees it, so they
   * always know what their username is meant to be, even while it fails to verify.
   */
  readonly claimedHandle: string | null;
  /**
   * The host people sign in at: the authorization server the repository's server names, or the
   * repository's server itself when it names none. Bluesky accounts read `bsky.social` here, not
   * the internal host their repository happens to sit on.
   */
  readonly server: string | null;
}

/** The fetch the server lookup uses. Tests pass a fake. */
export type FetchLike = (url: string, init?: { signal?: AbortSignal }) => Promise<Response>;

/** The URL of the `#atproto_pds` service in a DID document, or `null`. */
function pdsUrl(didDoc: unknown): URL | null {
  if (typeof didDoc !== 'object' || didDoc === null) return null;
  const services = (didDoc as { service?: unknown }).service;
  if (!Array.isArray(services)) return null;
  for (const service of services as unknown[]) {
    if (typeof service !== 'object' || service === null) continue;
    const { id, serviceEndpoint } = service as { id?: unknown; serviceEndpoint?: unknown };
    if (typeof id !== 'string' || !id.endsWith('#atproto_pds')) continue;
    if (typeof serviceEndpoint !== 'string') return null;
    try {
      const url = new URL(serviceEndpoint);
      return url.host ? url : null;
    } catch {
      return null;
    }
  }
  return null;
}

/**
 * The handle a DID document names in `alsoKnownAs` (`at://<handle>`), unverified, or `null`.
 *
 * @param didDoc - The DID document.
 * @returns The lower-cased handle, or `null` when the document names none.
 */
export function claimedHandle(didDoc: unknown): string | null {
  if (typeof didDoc !== 'object' || didDoc === null) return null;
  const aka = (didDoc as { alsoKnownAs?: unknown }).alsoKnownAs;
  if (!Array.isArray(aka)) return null;
  for (const entry of aka as unknown[]) {
    if (typeof entry !== 'string' || !entry.startsWith('at://')) continue;
    const handle = entry.slice('at://'.length).trim().toLowerCase();
    if (handle && handle !== HANDLE_INVALID && !handle.includes('/')) return handle;
  }
  return null;
}

/** The host of the `#atproto_pds` service in a DID document, or `null`. */
export function serverHost(didDoc: unknown): string | null {
  return pdsUrl(didDoc)?.host ?? null;
}

/**
 * The host of the authorization server a repository server names, or `null`.
 *
 * @remarks
 * Large hosts split the two: Bluesky keeps repositories on many internal servers and signs everyone
 * in at `bsky.social`. The repository server says which in its OAuth protected-resource metadata.
 */
export async function signInHost(pds: URL, fetchImpl: FetchLike): Promise<string | null> {
  try {
    const response = await fetchImpl(new URL('/.well-known/oauth-protected-resource', pds).href, {
      signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { authorization_servers?: unknown };
    const servers: unknown = body.authorization_servers;
    const first: unknown = Array.isArray(servers) ? (servers as unknown[])[0] : null;
    return typeof first === 'string' ? new URL(first).host || null : null;
  } catch {
    return null;
  }
}

/**
 * Resolve a DID's handle, confirming the handle points back at the DID, and its sign-in server.
 *
 * @param resolver - The identity resolver (the OAuth client's, or a standalone one).
 * @param did - The account DID.
 * @param fetchImpl - The fetch for the server's metadata; defaults to the global one.
 * @returns The verified handle and the server host; either is `null` when it cannot be confirmed.
 */
export async function resolveVerifiedAccount(
  resolver: IdentityResolver,
  did: string,
  fetchImpl: FetchLike = fetch,
): Promise<ResolvedAccount> {
  let info: Awaited<ReturnType<IdentityResolver['resolve']>>;
  try {
    info = await resolver.resolve(did, { signal: AbortSignal.timeout(LOOKUP_TIMEOUT_MS) });
  } catch {
    return { handle: null, claimedHandle: null, server: null };
  }
  if (info.did !== did) return { handle: null, claimedHandle: null, server: null };
  const pds = pdsUrl(info.didDoc);
  const handle = info.handle === HANDLE_INVALID ? null : info.handle;
  return {
    handle,
    claimedHandle: handle ?? claimedHandle(info.didDoc),
    server: pds ? ((await signInHost(pds, fetchImpl)) ?? pds.host) : null,
  };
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
