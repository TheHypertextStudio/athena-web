/**
 * `@docket/api` — cookie-backed server impersonation helpers.
 */
import { db, impersonationSession, staffUser, user } from '@docket/db';
import { and, desc, eq, gt, isNull } from 'drizzle-orm';
import type { Context } from 'hono';
import { deleteCookie, setCookie } from 'hono/cookie';

import type { ActiveImpersonationCtx, AppEnv, AuthUser } from '../context';
import { env } from '../env';

/** HTTP-only cookie carrying the active `impersonation_session` id across `/admin` and `/v1`. */
export const IMPERSONATION_COOKIE = 'docket.impersonation_id';

function cookieOptions(expiresAt?: Date) {
  const domain = env.BETTER_AUTH_COOKIE_DOMAIN?.trim();
  return {
    path: '/',
    httpOnly: true,
    sameSite: 'Lax' as const,
    secure: env.NODE_ENV === 'production',
    ...(domain ? { domain } : {}),
    ...(expiresAt ? { expires: expiresAt } : {}),
  };
}

/** Persist the active impersonation session id on an HTTP-only cookie. */
export function setImpersonationCookie(c: Context<AppEnv>, id: string, expiresAt: Date): void {
  setCookie(c, IMPERSONATION_COOKIE, id, cookieOptions(expiresAt));
}

/** Clear the active impersonation cookie. */
export function clearImpersonationCookie(c: Context<AppEnv>): void {
  deleteCookie(c, IMPERSONATION_COOKIE, cookieOptions());
}

/**
 * Resolve an active, non-expired impersonation session owned by the signed-in staff operator,
 * together with the target end-user record. Returns `null` if missing, ended, expired, or unowned.
 */
export async function resolveActiveImpersonationForProduct(
  operatorUserId: string,
  cookieId: string,
): Promise<{
  readonly impersonation: ActiveImpersonationCtx;
  readonly targetUser: AuthUser;
} | null> {
  const rows = await db
    .select({
      sess: impersonationSession,
      target: user,
    })
    .from(impersonationSession)
    .innerJoin(staffUser, eq(impersonationSession.staffUserId, staffUser.id))
    .innerJoin(user, eq(impersonationSession.targetUserId, user.id))
    .where(
      and(
        eq(impersonationSession.id, cookieId),
        eq(staffUser.userId, operatorUserId),
        isNull(impersonationSession.endedAt),
        gt(impersonationSession.expiresAt, new Date()),
      ),
    )
    .limit(1);

  const match = rows[0];
  if (!match) return null;

  const targetLabel = match.target.name || match.target.email;
  return {
    impersonation: {
      id: match.sess.id,
      staffUserId: match.sess.staffUserId,
      operatorUserId,
      targetUserId: match.target.id,
      targetLabel,
      expiresAt: match.sess.expiresAt.toISOString(),
    },
    targetUser: match.target,
  };
}

/**
 * Resolve the calling operator's current active impersonation (preferring the presented cookie id
 * when supplied, otherwise falling back to their latest open non-expired session).
 */
export async function findCurrentStaffImpersonation(staffUserId: string, cookieId?: string) {
  const now = new Date();
  const baseWhere = and(
    eq(impersonationSession.staffUserId, staffUserId),
    isNull(impersonationSession.endedAt),
    gt(impersonationSession.expiresAt, now),
  );
  const rows = await db
    .select({
      sess: impersonationSession,
      targetName: user.name,
      targetEmail: user.email,
    })
    .from(impersonationSession)
    .innerJoin(user, eq(impersonationSession.targetUserId, user.id))
    .where(cookieId ? and(baseWhere, eq(impersonationSession.id, cookieId)) : baseWhere)
    .orderBy(desc(impersonationSession.startedAt))
    .limit(1);

  const match = rows[0];
  if (!match) return null;

  return {
    sess: match.sess,
    targetLabel: match.targetName || match.targetEmail,
  };
}
