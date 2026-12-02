/**
 * `@docket/api` — service-admin org retention-hold read route (mounted under `/admin/orgs`).
 */
import { db, lifecycleHold } from '@docket/db';
import { desc, eq } from 'drizzle-orm';
import { Hono } from 'hono';

import { AdminHoldPage } from '../admin-wave3-dto';
import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zParam } from '../lib/validate';

import { idParam, loadOrg, toHoldOut } from './admin-serializers';

/** Sub-router reading retention holds for an organization. */
export const adminHoldsRoutes = new Hono<AppEnv>().get(
  '/:id/holds',
  apiDoc({
    tag: 'Admin',
    summary: 'List lifecycle holds for an org',
    response: AdminHoldPage,
    description:
      'Returns all placed lifecycle holds (active and released) for one organization, newest first.',
  }),
  zParam(idParam),
  async (c) => {
    const { id } = c.req.valid('param');
    await loadOrg(id);
    const rows = await db
      .select()
      .from(lifecycleHold)
      .where(eq(lifecycleHold.organizationId, id))
      .orderBy(desc(lifecycleHold.createdAt));
    return ok(c, AdminHoldPage, { items: rows.map(toHoldOut) });
  },
);
