/**
 * `@docket/api` — local/test-only demo tooling (mounted at `/internal/demo`).
 *
 * @remarks
 * `POST /orgs/:orgId/backdate` moves a freshly seeded workspace's server-stamped history onto the
 * demo clock that release captures use (see {@link backdateWorkspace}). The collateral seed in
 * `apps/web/e2e/tools/collateral-seed.ts` calls it last, after every record exists.
 *
 * The route rewrites history, so production must never answer it. `server.ts` registers it only
 * when `APP_MODE` is `local` or `test`, the same gate as the OAuth stub provider, and the handler
 * checks the gate again so a regression in the mount cannot expose it alone. Inside that gate the
 * caller must hold a session and be an active owner of the workspace, so one local account cannot
 * rewrite another's workspace either.
 *
 * The source window starts at the workspace's creation and ends when the call runs, after work
 * deferred by earlier requests has settled. The call refuses a target that does not end before the
 * workspace was created: the operation only moves time backwards, and a second call on an already
 * moved workspace would otherwise fold its demo history into itself.
 */
import { actor, db, organization, role } from '@docket/db';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { requireSessionPrincipal } from '../auth/principal-middleware';
import type { AppEnv } from '../context';
import { env } from '../env';
import { CapabilityError, ConflictError, NotFoundError } from '../error';
import { flushDeferredWork } from '../lib/after-response';
import { backdateWorkspace } from '../lib/demo-backdate';
import { zJson } from '../lib/validate';

/** The demo-time window a workspace's history should appear to span. */
const BackdateIn = z
  .object({
    startAt: z.iso.datetime({ offset: true }),
    endAt: z.iso.datetime({ offset: true }),
  })
  .refine(({ startAt, endAt }) => Date.parse(startAt) < Date.parse(endAt), {
    message: 'startAt must be before endAt.',
    path: ['endAt'],
  });

/** Whether this deployment may answer demo tooling at all. */
export function demoToolingEnabled(): boolean {
  return env.APP_MODE === 'local' || env.APP_MODE === 'test';
}

/** Throw unless the user is an active owner of the workspace. */
async function requireOwner(organizationId: string, userId: string): Promise<void> {
  const owners = await db
    .select({ id: actor.id })
    .from(actor)
    .innerJoin(role, eq(role.id, actor.roleId))
    .where(
      and(
        eq(actor.organizationId, organizationId),
        eq(actor.userId, userId),
        eq(actor.status, 'active'),
        eq(role.key, 'owner'),
      ),
    )
    .limit(1);
  if (owners.length === 0) throw new CapabilityError('Only a workspace owner can backdate it.');
}

/** Read the workspace's creation time, which opens the source window. */
async function workspaceCreatedAt(organizationId: string): Promise<Date> {
  const [row] = await db
    .select({ createdAt: organization.createdAt })
    .from(organization)
    .where(eq(organization.id, organizationId))
    .limit(1);
  if (!row) throw new NotFoundError();
  return row.createdAt;
}

/** Demo tooling routes; see the module remarks for the gate. */
const internalDemo = new Hono<AppEnv>()
  .use('*', async (c, next) => {
    // Answer exactly as an unregistered route would, so production reveals nothing here.
    if (!demoToolingEnabled()) return c.notFound();
    return next();
  })
  .use('*', requireSessionPrincipal)
  .post('/orgs/:orgId/backdate', zJson(BackdateIn), async (c) => {
    const organizationId = c.req.param('orgId');
    const userId = c.get('session')?.user.id ?? '';
    await requireOwner(organizationId, userId);
    const body = c.req.valid('json');
    const target = { from: new Date(body.startAt), to: new Date(body.endAt) };
    const createdAt = await workspaceCreatedAt(organizationId);
    if (target.to >= createdAt) {
      throw new ConflictError('The demo window must end before the workspace was created.');
    }
    await flushDeferredWork();
    const result = await backdateWorkspace(
      organizationId,
      { from: createdAt, to: new Date() },
      target,
    );
    return c.json({
      source: { from: result.source.from.toISOString(), to: result.source.to.toISOString() },
      target: { from: result.target.from.toISOString(), to: result.target.to.toISOString() },
      tables: result.tables,
      skipped: result.skipped,
    });
  });

export default internalDemo;
