/**
 * `@docket/api` — product-side active impersonation status and exit route (`/v1/me/impersonation`).
 */
import { db, impersonationSession } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { clearImpersonationCookie } from '../auth/impersonation';
import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { audit } from './admin-serializers';

const MeImpersonationActive = z.object({
  id: z.string(),
  targetUserId: z.string(),
  targetLabel: z.string(),
  expiresAt: z.string(),
});

/** Response schema for `GET /v1/me/impersonation` and `DELETE /v1/me/impersonation`. */
export const MeImpersonationOut = z.object({
  active: MeImpersonationActive.nullable(),
});

const meImpersonation = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({
      tag: 'Me',
      summary: 'Read active support impersonation',
      response: MeImpersonationOut,
      description:
        'Returns metadata about the active support-impersonation session if the current request is being viewed as another user, otherwise `{ active: null }`.',
    }),
    (c) => {
      const session = c.get('session');
      if (!session?.user.id) throw new AuthError('Authentication required.');
      const imp = c.get('impersonation') ?? null;
      return ok(c, MeImpersonationOut, {
        active: imp
          ? {
              id: imp.id,
              targetUserId: imp.targetUserId,
              targetLabel: imp.targetLabel,
              expiresAt: imp.expiresAt,
            }
          : null,
      });
    },
  )
  .delete(
    '/',
    apiDoc({
      tag: 'Me',
      summary: 'Exit active support impersonation',
      response: MeImpersonationOut,
      description:
        'Ends any active support-impersonation session on the caller cookie, records the closure audit event, and clears the impersonation cookie.',
    }),
    async (c) => {
      const session = c.get('session');
      if (!session?.user.id) throw new AuthError('Authentication required.');
      const imp = c.get('impersonation') ?? null;
      if (imp) {
        const [ended] = await db
          .update(impersonationSession)
          .set({ endedAt: new Date() })
          .where(and(eq(impersonationSession.id, imp.id), isNull(impersonationSession.endedAt)))
          .returning();
        if (ended) {
          await audit(db, imp.staffUserId, 'impersonation.ended', 'actor', ended.targetUserId, {
            impersonationId: imp.id,
          });
        }
      }
      clearImpersonationCookie(c);
      return ok(c, MeImpersonationOut, { active: null });
    },
  );

export default meImpersonation;
