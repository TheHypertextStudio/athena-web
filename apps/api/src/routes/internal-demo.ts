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
 *
 * `POST /orgs/:orgId/athena-work` stages Athena part way through work delegated from one task, so
 * a capture can show the task with Athena working on it. Locally Athena runs against a scripted
 * model inside the request that starts it, so no public route can leave a session running. The
 * route therefore opens the session through the same dispatcher the companion uses, links it to
 * the existing task, writes the person's request and Athena's progress notes at the demo times the
 * caller gives, and leaves the session `running`. Nothing executes it afterwards. The stamps are
 * written in demo time directly because the backdate cannot reach Athena's rows: they belong to
 * the owner's account rather than the workspace.
 */
import {
  actor,
  agentSession,
  db,
  organization,
  role,
  sessionActivity,
  task,
  type SessionActivityBody,
} from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { requireSessionPrincipal } from '../auth/principal-middleware';
import type { AppEnv } from '../context';
import { env } from '../env';
import { CapabilityError, ConflictError, NotFoundError } from '../error';
import { flushDeferredWork } from '../lib/after-response';
import { backdateWorkspace } from '../lib/demo-backdate';
import { zJson } from '../lib/validate';
import { assertProductCapability } from '../product-capability';
import { dispatchAthenaWork, resolveCanonicalConversation } from './agent-dispatch';
import { resolveAthenaWorkInvocation } from './me-athena-context';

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

/** Athena's staged work on one task: the person's request, then Athena's progress notes. */
const AthenaWorkIn = z
  .object({
    taskId: z.string().min(1),
    prompt: z.string().min(1).max(500),
    startedAt: z.iso.datetime({ offset: true }),
    steps: z
      .array(z.object({ at: z.iso.datetime({ offset: true }), text: z.string().min(1).max(2_000) }))
      .min(1)
      .max(20),
  })
  .refine(
    ({ startedAt, steps }) =>
      steps.every(
        (step, index) =>
          Date.parse(step.at) > Date.parse(index === 0 ? startedAt : (steps[index - 1]?.at ?? '')),
      ),
    { message: 'Each step must come after the request and the step before it.', path: ['steps'] },
  );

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

/** Throw unless the task is a live task of the workspace. */
async function requireWorkspaceTask(organizationId: string, taskId: string): Promise<void> {
  const rows = await db
    .select({ id: task.id })
    .from(task)
    .where(
      and(eq(task.id, taskId), eq(task.organizationId, organizationId), isNull(task.archivedAt)),
    )
    .limit(1);
  if (rows.length === 0) throw new NotFoundError();
}

/**
 * Open Athena's session on the task and leave it running with the given history.
 *
 * @param ownerUserId - The workspace owner who hands Athena the work.
 * @param organizationId - The workspace the task lives in.
 * @param body - The request and Athena's progress notes, in demo time.
 * @returns the staged session's id.
 */
async function stageAthenaWork(
  ownerUserId: string,
  organizationId: string,
  body: z.infer<typeof AthenaWorkIn>,
): Promise<string> {
  await requireWorkspaceTask(organizationId, body.taskId);
  const invocation = await resolveAthenaWorkInvocation(ownerUserId, {
    workspaceId: organizationId,
    source: { type: 'task', id: body.taskId },
  });
  await assertProductCapability(organizationId, 'athena');
  const conversation = await resolveCanonicalConversation(
    ownerUserId,
    organizationId,
    invocation.actorId,
  );
  const { session } = await dispatchAthenaWork({
    ownerUserId,
    prompt: body.prompt,
    organizationId,
    initiatorActorId: invocation.actorId,
    parentSessionId: conversation.id,
    taskId: body.taskId,
  });
  const startedAt = new Date(body.startedAt);
  await db.insert(sessionActivity).values([
    {
      sessionId: session.id,
      organizationId: null,
      type: 'response',
      body: {
        text: body.prompt,
        author: 'user',
        ...(invocation.context ? { context: invocation.context } : {}),
      } as SessionActivityBody,
      createdAt: startedAt,
      updatedAt: startedAt,
    },
    ...body.steps.map((step) => ({
      sessionId: session.id,
      organizationId: null,
      type: 'response' as const,
      body: { text: step.text, author: 'athena' } satisfies SessionActivityBody,
      createdAt: new Date(step.at),
      updatedAt: new Date(step.at),
    })),
  ]);
  const last = body.steps.at(-1);
  await db
    .update(agentSession)
    .set({
      status: 'running',
      createdAt: startedAt,
      startedAt,
      currentStep: last?.text ?? null,
      currentStepAt: last ? new Date(last.at) : startedAt,
    })
    .where(eq(agentSession.id, session.id));
  // A conversation opened by this call would otherwise be dated after the work it holds.
  if (conversation.createdAt > startedAt) {
    await db
      .update(agentSession)
      .set({ createdAt: startedAt })
      .where(eq(agentSession.id, conversation.id));
  }
  return session.id;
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
  })
  .post('/orgs/:orgId/athena-work', zJson(AthenaWorkIn), async (c) => {
    const organizationId = c.req.param('orgId');
    const userId = c.get('session')?.user.id ?? '';
    await requireOwner(organizationId, userId);
    const sessionId = await stageAthenaWork(userId, organizationId, c.req.valid('json'));
    return c.json({ sessionId }, 201);
  });

export default internalDemo;
