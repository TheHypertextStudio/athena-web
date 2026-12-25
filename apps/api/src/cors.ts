/**
 * `@docket/api` — the split CORS policy for the root server.
 */
import type { Context, MiddlewareHandler } from 'hono';
import { cors } from 'hono/cors';
import { SESSION_OWNER_HEADER } from '@docket/identity-access/session-contract';
import { SURFACE_HEADER } from '@docket/work/provenance-contract';

import type { AppEnv } from './context';
import { isReplayOwnerRequest, REPLAY_OWNER_HEADER } from './replay-owner-contract';

/**
 * The public half of the OAuth 2.0 Authorization Server surface: dynamic client
 * registration (RFC 7591), token exchange, introspection (RFC 7662), revocation (RFC 7009),
 * the JWKS, and the AS/RS discovery documents (RFC 8414 / RFC 9728). None of these carry the
 * caller's session cookie — a client authenticates itself with its own credentials or PKCE,
 * never with `BETTER_AUTH_TRUSTED_ORIGINS`'s cookie-bearing session — so unlike every other
 * route they must not require that strict, hand-maintained allowlist. Gating them behind it
 * defeats the point of dynamic registration: any MCP client's web UI has to be able to call
 * these without us maintaining a per-vendor origin list, or the next browser-hosted client
 * that isn't already on the list breaks the same way the first one did.
 *
 * `/api/auth/oauth2/authorize` is deliberately absent: the browser reaches it by a top-level
 * redirect, never a `fetch`, so CORS never applies to it regardless of policy.
 */
const PUBLIC_OAUTH_PATHS: ReadonlySet<string> = new Set([
  '/.well-known/oauth-protected-resource',
  '/.well-known/oauth-protected-resource/mcp',
  '/.well-known/oauth-protected-resource/v1',
  '/.well-known/oauth-authorization-server',
  '/.well-known/oauth-authorization-server/api/auth',
  '/.well-known/mcp-client.json',
  '/.well-known/lattice-client.json',
  '/api/auth/oauth2/register',
  '/api/auth/oauth2/token',
  '/api/auth/oauth2/introspect',
  '/api/auth/oauth2/revoke',
  '/api/auth/jwks',
]);

/**
 * The share-token header a "what am I working on" widget presents.
 *
 * @remarks
 * Duplicated as a literal rather than imported from `time/share` so this module stays free of
 * route/domain imports — CORS policy is read by people auditing what the server exposes, and it
 * should be legible without following an import into the Time Ledger.
 */
const SHARE_TOKEN_HEADER = 'X-Docket-Share-Token';

/**
 * Paths a person's own website may read, authorized by a token they minted rather than by their
 * session cookie.
 *
 * @remarks
 * Exactly one entry, and it answers one question — see `routes/time-public.ts`. It belongs to the
 * credential-free policy for the same reason the OAuth endpoints do: the caller authenticates
 * with something it holds, so a browser must never attach Docket's session cookie, and the set of
 * origins is by definition unknowable in advance (that is what "my personal site" means).
 */
const PUBLIC_SHARE_PATHS: ReadonlySet<string> = new Set(['/v1/public/time/status']);

const PUBLIC_WAITLIST_PATHS: ReadonlySet<string> = new Set(['/v1/public/waitlist']);

/**
 * The Docket mark, which anyone may read.
 *
 * @remarks
 * Three static images with no caller, no session and no tenant (`routes/brand-icons.ts`). An
 * `<img>` needs no CORS header, but an MCP client that fetches its connector icon through script
 * does — and that set of clients is as unknowable in advance as the OAuth one above.
 *
 * Written out rather than imported, which is the rule this file already follows for every other
 * path.
 */
const PUBLIC_ICON_PATHS: ReadonlySet<string> = new Set([
  '/favicon.ico',
  '/icons/icon-192.png',
  '/icons/icon-512.png',
]);

/**
 * Request headers a browser client is allowed to send.
 *
 * @remarks
 * A header absent from this list is not merely ignored — the preflight fails and the browser
 * never sends the request at all. So this list is the real boundary of what the conditional-
 * request and retry-safety contracts mean from a browser: `If-Match` that cannot be sent is a
 * lost-update guard that does not exist, and an `Idempotency-Key` that cannot be sent is a
 * duplicate create waiting to happen.
 */
const ALLOWED_REQUEST_HEADERS = [
  'Docket-Version',
  'Last-Event-ID',
  'Content-Type',
  'Authorization',
  // Conditional requests (RFC 9110 §13.1) — the write half of the entity-tag contract.
  'If-Match',
  'If-None-Match',
  // Retry safety on POST.
  'Idempotency-Key',
  // The app surface a write came from, recorded as provenance.
  SURFACE_HEADER,
  'Docket-Activity-Session',
];

/** Object-command POSTs may bind an offline-capable write to its captured account. */
const OBJECT_COMMAND_ALLOWED_REQUEST_HEADERS = [...ALLOWED_REQUEST_HEADERS, REPLAY_OWNER_HEADER];

/** Sign-out POSTs may bind the destructive request to the account that started it. */
const SIGN_OUT_ALLOWED_REQUEST_HEADERS = [...ALLOWED_REQUEST_HEADERS, SESSION_OWNER_HEADER];

/** Return whether this request can consume the captured sign-out account header. */
function isSessionOwnerRequest(method: string | undefined, path: string): boolean {
  return method === 'POST' && path === '/api/auth/sign-out';
}

function usesPublicCors(path: string): boolean {
  return (
    PUBLIC_OAUTH_PATHS.has(path) ||
    PUBLIC_SHARE_PATHS.has(path) ||
    PUBLIC_WAITLIST_PATHS.has(path) ||
    PUBLIC_ICON_PATHS.has(path)
  );
}

function requestedCorsHeaders(c: Context<AppEnv>): readonly string[] {
  if (c.req.method !== 'OPTIONS') return [];
  return (c.req.header('Access-Control-Request-Headers') ?? '')
    .split(',')
    .map((header) => header.trim().toLowerCase());
}

function usesBearerCors(c: Context<AppEnv>): boolean {
  const isRestPath = c.req.path === '/v1' || c.req.path.startsWith('/v1/');
  if (!isRestPath) return false;
  return (
    c.req.raw.headers.has('authorization') || requestedCorsHeaders(c).includes('authorization')
  );
}

/**
 * Response headers a browser client is allowed to read.
 *
 * @remarks
 * `fetch` exposes only a short safelist by default; everything else is present on the wire and
 * invisible to script. `Location` and `ETag` are the two that matter most here — without them a
 * client cannot learn where a create landed, cannot hold a tag to write against, and cannot
 * build a conditional request even though the server answers them correctly.
 */
const EXPOSED_RESPONSE_HEADERS = [
  'Docket-Version',
  'Docket-Revision',
  'X-Request-Id',
  'WWW-Authenticate',
  // Where a 201 put the new resource, and where a 202 reports progress.
  'Location',
  // The tag a client echoes back as `If-None-Match` or `If-Match`.
  'ETag',
  // What a 405 says it would have accepted.
  'Allow',
  // Whether a 202/201 was computed or replayed from an earlier attempt under the same key.
  'Idempotency-Replayed',
  // How long to wait before retrying an in-progress idempotency claim, a 429, or a 503.
  'Retry-After',
];

/** Environment subset used to derive normalized trusted browser origins for CORS and redirects. */
export interface TrustedOriginsEnv {
  /** Comma-separated allowlist of trusted browser origins (`BETTER_AUTH_TRUSTED_ORIGINS`). */
  readonly BETTER_AUTH_TRUSTED_ORIGINS?: string | undefined;
  /** Product web application origin (`WEB_URL`). */
  readonly WEB_URL?: string | undefined;
  /** Operator console origin (`ADMIN_URL`). */
  readonly ADMIN_URL?: string | undefined;
  /** Public Docket marketing site origin (`MARKETING_URL`). */
  readonly MARKETING_URL?: string | undefined;
  /** Public Athena product site origin (`ATHENA_SITE_URL`). */
  readonly ATHENA_SITE_URL?: string | undefined;
}

/** Normalize a raw URL or origin string to its canonical HTTP(S) `.origin`, or `null` if invalid. */
function normalizeHttpOrigin(raw: string | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (trimmed.length === 0) return null;
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

/**
 * Derive the deduplicated, normalized list of trusted browser origins from environment config.
 *
 * @remarks
 * Combines `BETTER_AUTH_TRUSTED_ORIGINS` with any explicitly configured site origins
 * (`WEB_URL`, `ADMIN_URL`, `MARKETING_URL`, `ATHENA_SITE_URL`) so deployments separating the
 * product app, marketing site, and Athena site never duplicate or hardcode hostnames in code.
 *
 * @param source - Environment variables carrying origin URLs.
 * @returns Deduplicated canonical HTTP(S) origins without trailing slashes.
 */
export function resolveTrustedOrigins(source: TrustedOriginsEnv): readonly string[] {
  const fromCsv = source.BETTER_AUTH_TRUSTED_ORIGINS?.split(',') ?? [];
  const rawCandidates = [
    ...fromCsv,
    source.WEB_URL,
    source.ADMIN_URL,
    source.MARKETING_URL,
    source.ATHENA_SITE_URL,
  ];
  const seen = new Set<string>();
  for (const candidate of rawCandidates) {
    const origin = normalizeHttpOrigin(candidate);
    if (origin) seen.add(origin);
  }
  return [...seen];
}

/**
 * Check whether an absolute HTTP(S) URL belongs to one of the configured trusted origins.
 *
 * @param candidate - Absolute URL string to validate before redirecting or echoing back.
 * @param trustedOrigins - Normalized trusted origins returned by {@link resolveTrustedOrigins}.
 * @returns True only when `candidate` parses as an HTTP(S) URL whose `.origin` is allowlisted.
 */
export function isTrustedOrigin(candidate: string, trustedOrigins: readonly string[]): boolean {
  const origin = normalizeHttpOrigin(candidate);
  if (!origin) return false;
  return trustedOrigins.includes(origin);
}

/**
 * Build the CORS middleware, which answers differently for credentialed and public routes.
 *
 * @remarks
 * A browser only reads a response header the server names in `Access-Control-Expose-Headers`,
 * so `Location`, `ETag`, and `Allow` are unreadable from script unless they are listed — the
 * HTTP contract exists, but a cross-origin client cannot see it. The same holds inbound for
 * `If-Match` and `Idempotency-Key`, which a preflight rejects unless `allowHeaders` names them.
 *
 * The OAuth discovery documents are public and unauthenticated, so they answer `*` rather than
 * the trusted-origin list. A wildcard origin and `credentials: true` are mutually exclusive per
 * the Fetch standard, so the public and credentialed policies use separate middleware.
 * Credentialed object-command POSTs use a third policy because no other route may receive the
 * replay-owner account binding.
 *
 * @param trustedOrigins - Origins allowed to send credentialed requests.
 * @returns middleware that dispatches to the credentialed or public policy per request.
 */
export function buildCorsMiddleware(trustedOrigins: readonly string[]): MiddlewareHandler<AppEnv> {
  const sessionCors = cors({
    origin: [...trustedOrigins],
    credentials: true,
    allowHeaders: ALLOWED_REQUEST_HEADERS,
    exposeHeaders: EXPOSED_RESPONSE_HEADERS,
  });
  const objectCommandCors = cors({
    origin: [...trustedOrigins],
    credentials: true,
    allowHeaders: OBJECT_COMMAND_ALLOWED_REQUEST_HEADERS,
    exposeHeaders: EXPOSED_RESPONSE_HEADERS,
  });
  const signOutCors = cors({
    origin: [...trustedOrigins],
    credentials: true,
    allowHeaders: SIGN_OUT_ALLOWED_REQUEST_HEADERS,
    exposeHeaders: EXPOSED_RESPONSE_HEADERS,
  });
  const uploadCors = cors({
    origin: [...trustedOrigins],
    credentials: false,
    allowMethods: ['PUT', 'OPTIONS'],
    allowHeaders: ['Content-Type', 'Content-Range', 'X-Docket-Upload-Token'],
    exposeHeaders: ['Range'],
  });
  const publicOAuthCors = cors({
    origin: '*',
    allowHeaders: [...ALLOWED_REQUEST_HEADERS, SHARE_TOKEN_HEADER],
    exposeHeaders: EXPOSED_RESPONSE_HEADERS,
  });
  return (c, next) => {
    if (/^\/v1\/file-uploads\/[^/]+\/bytes$/u.test(c.req.path)) return uploadCors(c, next);
    if (usesPublicCors(c.req.path) || usesBearerCors(c)) return publicOAuthCors(c, next);

    const method =
      c.req.method === 'OPTIONS' ? c.req.header('Access-Control-Request-Method') : c.req.method;
    if (isReplayOwnerRequest(method, c.req.path)) return objectCommandCors(c, next);
    if (isSessionOwnerRequest(method, c.req.path)) return signOutCors(c, next);
    return sessionCors(c, next);
  };
}
