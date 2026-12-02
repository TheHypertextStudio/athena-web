/**
 * `@docket/api` — service-admin impersonation sub-router (mounted at `/admin/impersonations`).
 */
import { db, impersonationSession, user } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { getCookie } from 'hono/cookie';

import { AdminImpersonationOut, StartImpersonationBody } from '../admin-dto';
import { AdminCurrentImpersonationOut } from '../admin-wave3-dto';
import {
  clearImpersonationCookie,
  findCurrentStaffImpersonation,
  IMPERSONATION_COOKIE,
  setImpersonationCookie,
} from '../auth/impersonation';
import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { created, ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam } from '../lib/validate';

import { audit, impersonationParam, toImpersonationOut } from './admin-serializers';

/** Sub-router for starting, inspecting, and ending support-impersonation sessions. */
export const adminImpersonationRoutes = new Hono<AppEnv>()
  .get(
    '/current',
    apiDoc({
      tag: 'Admin',
      summary: 'Get the calling operator active impersonation session',
      response: AdminCurrentImpersonationOut,
      description:
        'Returns the active, non-expired impersonation session owned by the signed-in operator (from the impersonation cookie or latest open session), or `{ active: null }`.',
    }),
    async (c) => {
      const { staffUserId } = c.get('staffCtx');
      const cookieId = getCookie(c, IMPERSONATION_COOKIE);
      const current = await findCurrentStaffImpersonation(staffUserId, cookieId);
      if (!current) {
        if (cookieId) clearImpersonationCookie(c);
        return ok(c, AdminCurrentImpersonationOut, { active: null });
      }
      return ok(c, AdminCurrentImpersonationOut, {
        active: { ...toImpersonationOut(current.sess), targetLabel: current.targetLabel },
      });
    },
  )
  .post(
    '/',
    apiDoc({
      status: 201,
      tag: 'Admin',
      summary: 'Start an impersonation session',
      response: AdminImpersonationOut,
      description:
        'Opens a time-boxed, audited support-impersonation session so an operator can view the product as a specific end-user while debugging a ticket.',
    }),
    zJson(StartImpersonationBody),
    async (c) => {
      const { targetUserId, reason, ttlMinutes } = c.req.valid('json');
      const { staffUserId } = c.get('staffCtx');
      const targetRows = await db
        .select({ id: user.id })
        .from(user)
        .where(eq(user.id, targetUserId))
        .limit(1);
      if (!targetRows[0]) throw new NotFoundError('Target user not found');
      const expiresAt = new Date(Date.now() + ttlMinutes * 60_000);
      const inserted = await db
        .insert(impersonationSession)
        .values({ staffUserId, targetUserId, reason, expiresAt })
        .returning();
      const sess = inserted[0];
      /* v8 ignore next -- @preserve defensive: insert always returns the inserted row */
      if (!sess) throw new NotFoundError('Impersonation insert returned no row');
      await audit(db, staffUserId, 'impersonation.started', 'actor', targetUserId, {
        impersonationId: sess.id,
        reason,
        ttlMinutes,
      });
      setImpersonationCookie(c, sess.id, sess.expiresAt);
      return created(c, AdminImpersonationOut, toImpersonationOut(sess), null);
    },
  )
  .post(
    '/:id/end',
    apiDoc({
      tag: 'Admin',
      summary: 'End an impersonation session',
      response: AdminImpersonationOut,
      description:
        'Closes an active support-impersonation session before its TTL elapses, stamping `endedAt`.',
    }),
    zParam(impersonationParam),
    async (c) => {
      const { id } = c.req.valid('param');
      const { staffUserId } = c.get('staffCtx');
      const ended = await db
        .update(impersonationSession)
        .set({ endedAt: new Date() })
        .where(and(eq(impersonationSession.id, id), isNull(impersonationSession.endedAt)))
        .returning();
      const sess = ended[0];
      if (!sess) throw new NotFoundError('Active impersonation session not found');
      await audit(db, staffUserId, 'impersonation.ended', 'actor', sess.targetUserId, {
        impersonationId: id,
      });
      clearImpersonationCookie(c);
      return ok(c, AdminImpersonationOut, toImpersonationOut(sess));
    },
  );
