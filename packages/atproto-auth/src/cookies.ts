/**
 * `@docket/atproto-auth` — the signed, HttpOnly cookie that binds a parked identity to the browser
 * that completed consent. A URL can be forwarded; this cookie cannot leave the browser.
 */
import type { GenericEndpointContext } from 'better-auth';

import { PENDING_TTL_MS } from './pending';

/** Cookie that binds a parked identity to the browser that completed consent. */
export const PENDING_COOKIE = 'atproto_pending';

/** The cookie name and attributes for the parked-identity cookie. */
function pendingCookie(
  ctx: GenericEndpointContext,
): ReturnType<GenericEndpointContext['context']['createAuthCookie']> {
  return ctx.context.createAuthCookie(PENDING_COOKIE, { maxAge: PENDING_TTL_MS / 1000 });
}

/** Bind a parked identity to this browser. */
export async function writePendingCookie(
  ctx: GenericEndpointContext,
  token: string,
): Promise<void> {
  const cookie = pendingCookie(ctx);
  await ctx.setSignedCookie(cookie.name, token, ctx.context.secret, cookie.attributes);
}

/** Read this browser's parked-identity token, or `null`. */
export async function readPendingCookie(ctx: GenericEndpointContext): Promise<string | null> {
  const value = await ctx.getSignedCookie(pendingCookie(ctx).name, ctx.context.secret);
  return typeof value === 'string' && value !== '' ? value : null;
}

/** Forget this browser's parked identity. */
export function clearPendingCookie(ctx: GenericEndpointContext): void {
  const cookie = pendingCookie(ctx);
  ctx.setCookie(cookie.name, '', { ...cookie.attributes, maxAge: 0 });
}
