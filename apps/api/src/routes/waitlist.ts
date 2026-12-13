/**
 * `routes/waitlist` — anonymous public waitlist signup endpoint (`POST /v1/public/waitlist`).
 *
 * @remarks
 * Mounted outside the authenticated `/v1` app alongside {@link ./time-public} and {@link ./publish-public}
 * so public product websites (`athena-site`, `docket-site`) can enroll pre-launch waitlist entries
 * without a session cookie. Repeated submissions for the same `(product, normalizedEmail)` stay
 * idempotent via `onConflictDoNothing()`.
 */
import { db, waitlistEntry } from '@docket/db';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { zJson } from '../lib/validate';

/** Absolute path for anonymous waitlist signup, kept aligned with `cors.ts`. */
export const PUBLIC_WAITLIST_PATH = '/v1/public/waitlist';

const WaitlistJoinIn = z.object({
  email: z.email().trim().min(3).max(320),
  product: z.enum(['athena', 'docket']).default('athena'),
  source: z.string().trim().min(1).max(64).optional(),
});

const WaitlistJoinOut = z.object({
  ok: z.literal(true),
  status: z.enum(['joined', 'already_joined']),
});

/** Public waitlist router accepting anonymous JSON submissions. */
const waitlistRoutes = new Hono<AppEnv>().post('/', zJson(WaitlistJoinIn), async (c) => {
  const { email, product, source } = c.req.valid('json');
  const trimmedEmail = email.trim();
  const normalizedEmail = trimmedEmail.toLowerCase();

  const inserted = await db
    .insert(waitlistEntry)
    .values({
      email: trimmedEmail,
      normalizedEmail,
      product,
      source: source ?? null,
    })
    .onConflictDoNothing({
      target: [waitlistEntry.product, waitlistEntry.normalizedEmail],
    })
    .returning({ id: waitlistEntry.id });

  c.header('Cache-Control', 'no-store');
  return ok(c, WaitlistJoinOut, {
    ok: true,
    status: inserted.length > 0 ? 'joined' : 'already_joined',
  });
});

export default waitlistRoutes;
