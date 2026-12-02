/**
 * `@docket/api` — session middleware.
 */
import { auth } from '@docket/auth';
import type { Context, MiddlewareHandler } from 'hono';
import { getCookie } from 'hono/cookie';

import type { AppEnv, AuthSession } from '../context';
import { AuthError, CapabilityError } from '../error';
import { isReplayOwnerRequest, REPLAY_OWNER_HEADER } from '../replay-owner-contract';
import {
  clearImpersonationCookie,
  IMPERSONATION_COOKIE,
  resolveActiveImpersonationForProduct,
} from './impersonation';

/**
 * Better Auth's own mount. Requests here resolve and re-issue their session cookies inside the
 * handler, so resolving one first is a duplicate read whose `Set-Cookie` would collide with the
 * handler's own.
 */
const AUTH_ROUTE_PREFIX = '/api/auth/';

function authorizationOwnsIdentity(c: Context<AppEnv>): boolean {
  const path = c.req.path;
  return (
    c.req.raw.headers.has('authorization') &&
    (path === '/v1' ||
      path.startsWith('/v1/') ||
      path === '/admin' ||
      path.startsWith('/admin/') ||
      path === '/mcp')
  );
}

function setSessionPrincipal(c: Context<AppEnv>, session: AuthSession): void {
  c.set('session', session);
  c.set(
    'principal',
    session
      ? {
          kind: 'session',
          userId: session.user.id,
          user: session.user,
          session: session.session,
        }
      : null,
  );
}

/**
 * Resolve the Better Auth session from request headers into `c.var.session`.
 *
 * @remarks
 * Better Auth resolves the live database session on every request. The session-data cookie cache
 * and sliding refresh are disabled, so account changes cannot leave an independently valid browser
 * identity behind. Response headers are still forwarded because Better Auth owns its cookie
 * protocol and may issue cleanup headers while resolving an expired session.
 */
export const sessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.req.path.startsWith(AUTH_ROUTE_PREFIX)) {
    c.set('session', null);
    c.set('principal', null);
    c.set('impersonation', null);
    await next();
    return;
  }

  if (authorizationOwnsIdentity(c)) {
    c.set('session', null);
    c.set('principal', null);
    c.set('impersonation', null);
    await next();
    return;
  }

  const { headers, response } = await auth.api.getSession({
    headers: c.req.raw.headers,
    returnHeaders: true,
  });
  for (const cookie of headers.getSetCookie()) c.header('set-cookie', cookie, { append: true });

  const isProductPath = c.req.path === '/v1' || c.req.path.startsWith('/v1/');
  const impersonationId = isProductPath ? getCookie(c, IMPERSONATION_COOKIE) : undefined;
  if (response?.user.id && impersonationId) {
    const resolved = await resolveActiveImpersonationForProduct(response.user.id, impersonationId);
    if (resolved) {
      c.set('impersonation', resolved.impersonation);
      setSessionPrincipal(c, { ...response, user: resolved.targetUser });
      await next();
      return;
    }
    clearImpersonationCookie(c);
  }

  c.set('impersonation', null);
  setSessionPrincipal(c, response);
  await next();
};

/**
 * Re-resolve the session against the database for a destructive or validity-sensitive operation.
 *
 * @param c - The request context.
 * @returns The live session, or `null` when it has been revoked or expired.
 *
 * @remarks
 * The global session cache is disabled, but these call sites retain the explicit
 * `disableCookieCache` option as a local invariant. A future cache policy change therefore cannot
 * weaken device revocation, account deletion, recovery-code issuance, or replay-owner binding.
 */
export async function readAuthoritativeSession(c: Context<AppEnv>): Promise<AuthSession> {
  if (c.req.raw.headers.has('authorization') || c.get('principal')?.kind === 'oauth') return null;
  return await auth.api.getSession({
    headers: c.req.raw.headers,
    query: { disableCookieCache: true },
  });
}

/**
 * Overwrite `c.var.session` with the authoritative answer for a whole route subtree.
 *
 * @remarks
 * Mounted on the surfaces where acting on a revoked session would be the bug rather than a
 * momentary staleness — the device list and its revoke actions, account deletion, recovery-code
 * minting. Handlers below it read `c.var.session` exactly as they always have while this middleware
 * preserves an explicit database-backed boundary.
 */
export const authoritativeSessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  if (c.get('principal')?.kind === 'oauth') {
    c.set('session', null);
    throw new CapabilityError();
  }
  if (c.req.raw.headers.has('authorization')) {
    c.set('session', null);
    throw new AuthError();
  }
  setSessionPrincipal(c, await readAuthoritativeSession(c));
  await next();
};

/**
 * Bind an offline-capable live attempt or replay to its captured account.
 *
 * @remarks
 * Every ordinary session read is database-backed. The replay-owner header adds a separate claim:
 * the live session must still belong to the account that captured the queued write. Only the
 * atomically idempotent object-command POST route may carry {@link REPLAY_OWNER_HEADER}.
 */
export const replayOwnerSessionMiddleware: MiddlewareHandler<AppEnv> = async (c, next) => {
  const replayOwnerId = c.req.header(REPLAY_OWNER_HEADER);
  if (replayOwnerId === undefined) {
    await next();
    return;
  }
  if (!isReplayOwnerRequest(c.req.method, c.req.path)) throw new AuthError();
  if (c.get('principal')?.kind === 'oauth') {
    throw new CapabilityError();
  }
  if (c.req.raw.headers.has('authorization')) {
    throw new AuthError();
  }

  const liveSession = await readAuthoritativeSession(c);
  setSessionPrincipal(c, liveSession);
  if (liveSession?.user.id !== replayOwnerId) throw new AuthError();

  await next();
};
