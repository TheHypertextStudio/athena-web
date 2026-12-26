/**
 * `@docket/api` — daily-plan router (TOP-LEVEL, mounted at `/v1/daily-plan`).
 *
 * @remarks
 * A cross-org, personal surface: it reads `c.get('session')` directly (NOT `actorCtx`)
 * and resolves the caller's {@link hub} via `hub.userId = session.user.id`. Items
 * reference a Task in any org where the caller is an active, unarchived human Actor. On create,
 * the referenced `(refOrganizationId, refTaskId)` must be currently viewable through the canonical
 * task grant/visibility resolver, else a 404 (existence-hiding). Day drafts use the same gate
 * before saving or confirming. A null session throws {@link AuthError}.
 */
import { actor, db, dailyPlanDay, dailyPlanItem, hub, task } from '@docket/db';
import {
  AcceptedDailyPlan,
  acceptDailyDraft,
  reviseDailyPlan,
} from '@docket/planning/daily-plan-flow';
import {
  DailyPlanItemCreate,
  DailyPlanItemOut,
  DailyPlanItemUpdate,
} from '@docket/planning/daily-plan-contract';
import { CursorQuery, pageOf } from '../contracts/pagination';
import { and, asc, eq, gt, inArray, isNull, or, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, ConflictError, NotFoundError, ValidationError } from '../error';
import { created, ok } from '../lib/ok';
import { decodeTupleCursor, pageResultByTuple } from '../lib/list-cursor';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';
import {
  buildDayRead,
  confirmInput,
  dayOut,
  dayParam,
  dayReadOut,
  draftInput,
  toDayOut,
} from './daily-plan-day-read';
import { buildTaskViewFilter } from './task-helpers';
import { saveDailyDraft } from './daily-plan-draft-write';
import { buildDailyProposal, proposalInput, proposalOut } from './daily-plan-proposal';
import { loadSchedulingPreferences } from '../services/scheduling/repository';
import { projectAcceptedDailyPlan } from './daily-plan-confirm-write';
import { requireLegacyPlanMutation } from '../services/scheduling/daily-plan-compatibility';
import { dailyPlanningWorkRoutes } from './daily-planning-work';
import {
  draftRemovalEvents,
  planBeforeSave,
  recordPlanningEvents,
  type PlanningEventInput,
} from '../services/planning-events';

type DailyPlanItemRow = typeof dailyPlanItem.$inferSelect;

/** The columns a daily-plan item PATCH writes: only the keys present in the body. */
function itemUpdateSet(body: z.infer<typeof DailyPlanItemUpdate>) {
  return {
    ...(body.status !== undefined ? { status: body.status } : {}),
    ...(body.sort !== undefined ? { sort: body.sort } : {}),
    ...(body.timeboxStartsAt !== undefined
      ? { timeboxStartsAt: body.timeboxStartsAt ? new Date(body.timeboxStartsAt) : null }
      : {}),
    ...(body.timeboxEndsAt !== undefined
      ? { timeboxEndsAt: body.timeboxEndsAt ? new Date(body.timeboxEndsAt) : null }
      : {}),
  };
}

/** The planning event recorded when a plan item is first marked done. */
function completionEvent(hubId: string, userId: string, row: DailyPlanItemRow): PlanningEventInput {
  return {
    hubId,
    userId,
    date: row.date,
    taskId: row.refTaskId,
    organizationId: row.refOrganizationId,
    kind: 'completed',
  };
}

function changesTimebox(body: z.infer<typeof DailyPlanItemUpdate>): boolean {
  return body.timeboxStartsAt !== undefined || body.timeboxEndsAt !== undefined;
}

function toOut(d: DailyPlanItemRow): z.input<typeof DailyPlanItemOut> {
  return {
    id: d.id,
    refOrganizationId: d.refOrganizationId,
    refTaskId: d.refTaskId,
    date: d.date,
    sort: d.sort,
    status: d.status,
    timeboxStartsAt: d.timeboxStartsAt?.toISOString() ?? null,
    timeboxEndsAt: d.timeboxEndsAt?.toISOString() ?? null,
    createdAt: d.createdAt.toISOString(),
  };
}

/** Resolve (or 404) the caller's Hub id from the session user. */
async function resolveHubId(userId: string): Promise<string> {
  const rows = await db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Hub not found');
  return row.id;
}

/** A task named by a draft or plan item, in the organization the caller says owns it. */
interface PlannedTaskRef {
  readonly organizationId: string;
  readonly taskId: string;
}

/**
 * Assert that the session user is an active human viewer of every one of these current, in-org Tasks.
 *
 * A daily-plan row is only a personal pointer, so creating one cannot grant access to the
 * referenced work. Reuse the task visibility resolver rather than reproducing grant semantics.
 * The tasks are read together, so a long plan costs the same number of round trips as a short one.
 *
 * @throws NotFoundError when any task is missing, archived, or not visible to the caller.
 */
async function requireViewableTasks(
  userId: string,
  refs: readonly PlannedTaskRef[],
): Promise<void> {
  if (refs.length === 0) return;
  const organizationIds = [...new Set(refs.map((ref) => ref.organizationId))];
  const [callers, tasks] = await Promise.all([
    db
      .select({ id: actor.id, organizationId: actor.organizationId })
      .from(actor)
      .where(
        and(
          eq(actor.userId, userId),
          inArray(actor.organizationId, organizationIds),
          eq(actor.kind, 'human'),
          eq(actor.status, 'active'),
          isNull(actor.archivedAt),
        ),
      ),
    db
      .select({
        id: task.id,
        organizationId: task.organizationId,
        teamId: task.teamId,
        projectId: task.projectId,
        programId: task.programId,
        visibility: task.visibility,
      })
      .from(task)
      .where(
        and(
          inArray(task.id, [...new Set(refs.map((ref) => ref.taskId))]),
          inArray(task.organizationId, organizationIds),
          isNull(task.archivedAt),
        ),
      ),
  ]);
  const canView = new Map(
    await Promise.all(
      callers.map(
        async (caller) =>
          [
            caller.organizationId,
            await buildTaskViewFilter(caller.organizationId, caller.id),
          ] as const,
      ),
    ),
  );
  const found = new Map(tasks.map((row) => [row.id, row]));
  for (const ref of refs) {
    const row = found.get(ref.taskId);
    if (row?.organizationId !== ref.organizationId || !canView.get(ref.organizationId)?.(row))
      throw new NotFoundError('Task not found');
  }
}

const listQuery = CursorQuery.extend({ date: z.iso.date() });
const idParam = z.object({ id: z.string() });
/** Daily-plan router: accepted day history, editable drafts, and legacy item operations. */
const dailyPlan = new Hono<AppEnv>()
  .route('/', dailyPlanningWorkRoutes)
  .get(
    '/day/:date',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Read a daily planning draft and accepted history',
      response: dayReadOut,
      description:
        "Return the caller's draft, accepted history, visible task state, agenda events, and time-ledger work for one day.",
    }),
    zParam(dayParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date } = c.req.valid('param');
      const hubId = await resolveHubId(session.user.id);
      const [row] = await db
        .select()
        .from(dailyPlanDay)
        .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
        .limit(1);
      return ok(c, dayReadOut, await buildDayRead(session.user.id, hubId, date, row));
    },
  )
  .post(
    '/day/:date/proposal',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Propose an editable daily plan',
      response: proposalOut,
      description:
        'Build a deterministic proposal from visible work, actual time, dependencies, and the person’s work windows without writing a draft or accepting a plan.',
    }),
    zParam(dayParam),
    zJson(proposalInput),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date } = c.req.valid('param');
      const body = c.req.valid('json');
      if (body.draft && body.draft.date !== date)
        throw new ValidationError([
          { path: ['draft', 'date'], message: 'Draft date must match the requested day' },
        ]);
      await requireViewableTasks(session.user.id, body.draft?.tasks ?? []);
      const hubId = await resolveHubId(session.user.id);
      const [row] = await db
        .select()
        .from(dailyPlanDay)
        .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
        .limit(1);
      return ok(
        c,
        proposalOut,
        await buildDailyProposal({ userId: session.user.id, hubId, date, row, ...body }),
      );
    },
  )
  .put(
    '/day/:date/draft',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Save a resumable daily planning draft',
      response: dayOut,
      description:
        "Save the caller's editable draft and resume step. The accepted plan and recorded work do not change.",
    }),
    zParam(dayParam),
    zJson(draftInput),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date } = c.req.valid('param');
      const { draft, resumeStep: step, expectedRevision } = c.req.valid('json');
      if (draft.date !== date) {
        throw new ValidationError([
          { path: ['draft', 'date'], message: 'Draft date must match the requested day' },
        ]);
      }
      await requireViewableTasks(session.user.id, draft.tasks);
      const hubId = await resolveHubId(session.user.id);
      const [before] = await db
        .select()
        .from(dailyPlanDay)
        .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
        .limit(1);
      const row = await saveDailyDraft({
        hubId,
        date,
        draft,
        resumeStep: step,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      });
      await recordPlanningEvents(
        db,
        await draftRemovalEvents({
          hubId,
          userId: session.user.id,
          date,
          previous: planBeforeSave(before),
          next: draft,
        }),
      );
      return ok(c, dayOut, toDayOut(date, row));
    },
  )
  .post(
    '/day/:date/confirm',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Accept a daily planning draft',
      response: dayOut,
      description:
        'Accept the draft as the original commitment or a later revision. Confirmation never starts a timer or rewrites actual work.',
    }),
    zParam(dayParam),
    zJson(confirmInput),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date } = c.req.valid('param');
      const { expectedRevision } = c.req.valid('json');
      const hubId = await resolveHubId(session.user.id);
      const [existing] = await db
        .select()
        .from(dailyPlanDay)
        .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, date)))
        .limit(1);
      if (!existing?.draft) throw new ConflictError('No draft is ready to confirm');
      if (expectedRevision !== undefined && expectedRevision !== existing.revision)
        throw new ConflictError('The planning draft changed before confirmation');
      const confirmedDraft = existing.draft;
      await requireViewableTasks(session.user.id, confirmedDraft.tasks);
      const acceptedAt = new Date().toISOString();
      const preferences = await loadSchedulingPreferences(db, hubId);
      const accepted = existing.accepted
        ? reviseDailyPlan(AcceptedDailyPlan.parse(existing.accepted), confirmedDraft, acceptedAt)
        : acceptDailyDraft(confirmedDraft, acceptedAt);
      const row = await db.transaction(async (tx) => {
        const [updated] = await tx
          .update(dailyPlanDay)
          .set({
            draft: null,
            accepted,
            resumeStep: 'plan_today',
            revision: sql`${dailyPlanDay.revision} + 1`,
          })
          .where(
            and(
              eq(dailyPlanDay.hubId, hubId),
              eq(dailyPlanDay.date, date),
              eq(dailyPlanDay.draft, confirmedDraft),
              eq(dailyPlanDay.revision, existing.revision),
            ),
          )
          .returning();
        if (!updated) throw new ConflictError('The planning draft changed before confirmation');
        await projectAcceptedDailyPlan(tx, {
          hubId,
          date,
          snapshot: confirmedDraft,
          acceptedAt: accepted.original.acceptedAt,
          timezone: preferences.timezone,
        });
        return updated;
      });
      return ok(c, dayOut, toDayOut(date, row));
    },
  )
  .get(
    '/',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Get the daily plan',
      response: pageOf(DailyPlanItemOut),
      description: `Return the caller's personal daily plan for one required calendar \`date\`, ordered by \`sort ASC, id ASC\`. Pages default to 50 items, accept at most 100, and omit \`nextCursor\` at exhaustion. Reuse a cursor only for the same date. The plan can contain work from several workspaces but contains only the caller's items.

Session-only, no capability. Returns 401 when unauthenticated and 404 when the caller has no Hub. This read has no side effects. Related: \`POST /\` to add an item, \`PATCH /:id\` to reorder, complete, or timebox it, \`DELETE /:id\` to remove it, and \`GET /hub/today\` for the cross-workspace Today view.`,
    }),
    zQuery(listQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { date, cursor, limit } = c.req.valid('query');
      const hubId = await resolveHubId(session.user.id);
      const boundary = decodeTupleCursor(cursor);
      if (
        boundary &&
        (boundary.length !== 2 ||
          typeof boundary[0] !== 'number' ||
          !Number.isInteger(boundary[0]) ||
          typeof boundary[1] !== 'string')
      ) {
        throw new ValidationError([
          { path: ['cursor'], message: 'The cursor is invalid or expired.' },
        ]);
      }
      const boundarySort = boundary?.[0] as number | undefined;
      const boundaryId = boundary?.[1] as string | undefined;
      const rows = await db
        .select()
        .from(dailyPlanItem)
        .where(
          and(
            eq(dailyPlanItem.hubId, hubId),
            eq(dailyPlanItem.date, date),
            boundarySort !== undefined && boundaryId
              ? or(
                  gt(dailyPlanItem.sort, boundarySort),
                  and(eq(dailyPlanItem.sort, boundarySort), gt(dailyPlanItem.id, boundaryId)),
                )
              : undefined,
          ),
        )
        .orderBy(asc(dailyPlanItem.sort), asc(dailyPlanItem.id))
        .limit(limit + 1);
      return ok(
        c,
        pageOf(DailyPlanItemOut),
        pageResultByTuple(rows.map(toOut), limit, (item) => [item.sort, item.id]),
      );
    },
  )
  .post(
    '/',
    apiDoc({
      status: 201,
      tag: 'DailyPlan',
      summary: 'Add a daily-plan item',
      response: DailyPlanItemOut,
      description: `Add a visible task to the caller's daily plan for \`date\`. Supply \`refOrganizationId\` and \`refTaskId\`, plus an optional sort position and timebox. The caller must be an active member of the task's organization and must be able to view the task. Docket returns 404 when any of those conditions is not met.

The new item starts with status \`planned\` and appears in \`GET /daily-plan\` and \`GET /v1/hub/today\`. The authenticated user owns the item; the request cannot choose another owner.`,
    }),
    zJson(DailyPlanItemCreate),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const body = c.req.valid('json');
      const hubId = await resolveHubId(session.user.id);

      await requireViewableTasks(session.user.id, [
        { organizationId: body.refOrganizationId, taskId: body.refTaskId },
      ]);

      const inserted = await db
        .insert(dailyPlanItem)
        .values({
          hubId,
          refOrganizationId: body.refOrganizationId,
          refTaskId: body.refTaskId,
          date: body.date,
          ...(body.sort !== undefined ? { sort: body.sort } : {}),
          ...(body.timeboxStartsAt !== undefined
            ? { timeboxStartsAt: body.timeboxStartsAt ? new Date(body.timeboxStartsAt) : null }
            : {}),
          ...(body.timeboxEndsAt !== undefined
            ? { timeboxEndsAt: body.timeboxEndsAt ? new Date(body.timeboxEndsAt) : null }
            : {}),
        })
        .returning();
      const row = inserted[0];
      /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
      if (!row) throw new Error('daily plan item insert returned no row');
      return created(c, DailyPlanItemOut, toOut(row), null);
    },
  )
  .patch(
    '/:id',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Update a daily-plan item',
      response: DailyPlanItemOut,
      description: `Update a daily-plan item's lifecycle: mark it \`done\`/\`planned\` (\`status\`), reorder it within the day (\`sort\`), or set/clear its calendar timebox (\`timeboxStartsAt\`/\`timeboxEndsAt\`). All body fields are optional — only the keys present are written, so this is a partial update; a null timebox value clears that side of the window. An accepted daily plan requires a previewed revision for timebox changes and returns **409 (\`accepted_plan_requires_revision\`)**. The task reference and date are immutable here (remove and re-add to retarget).

**Ownership is enforced first:** the item must exist under the caller's own Hub (\`(id, hubId)\`), else **404 (Daily plan item not found)** — a caller cannot patch another person's plan item. The status/timebox changes flow into \`GET /daily-plan\` and the Hub Today calendar pane. Session-only, no capability; 401 when unauthenticated, 404 if the caller has no Hub or the item isn't theirs.`,
    }),
    zParam(idParam),
    zJson(DailyPlanItemUpdate),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const hubId = await resolveHubId(session.user.id);

      const existing = await db
        .select({
          id: dailyPlanItem.id,
          date: dailyPlanItem.date,
          status: dailyPlanItem.status,
          refTaskId: dailyPlanItem.refTaskId,
          refOrganizationId: dailyPlanItem.refOrganizationId,
        })
        .from(dailyPlanItem)
        .where(and(eq(dailyPlanItem.id, id), eq(dailyPlanItem.hubId, hubId)))
        .limit(1);
      if (!existing[0]) throw new NotFoundError('Daily plan item not found');
      if (changesTimebox(body)) await requireLegacyPlanMutation(db, hubId, existing[0].date);

      const updated = await db
        .update(dailyPlanItem)
        .set(itemUpdateSet(body))
        .where(and(eq(dailyPlanItem.id, id), eq(dailyPlanItem.hubId, hubId)))
        .returning();
      const row = updated[0];
      /* v8 ignore next -- @preserve defensive: the daily-plan item was verified to exist above */
      if (!row) throw new NotFoundError('Daily plan item not found');
      if (body.status === 'done' && existing[0].status !== 'done') {
        await recordPlanningEvents(db, [completionEvent(hubId, session.user.id, row)]);
      }
      return ok(c, DailyPlanItemOut, toOut(row));
    },
  )
  .delete(
    '/:id',
    apiDoc({
      tag: 'DailyPlan',
      summary: 'Remove a daily-plan item',
      response: DailyPlanItemOut,
      description: `Remove a Task from the caller's daily plan and return the removed item so the client can confirm the change or offer Undo. This only removes the Task from that day. The Task itself is unchanged. An accepted daily plan requires a previewed revision and returns **409 (\`accepted_plan_requires_revision\`)**.

An item that does not belong to the caller, or an unknown id, returns **404 (Daily plan item not found)**. Session-only, no capability. Returns 401 when unauthenticated and 404 when the caller has no Hub.`,
    }),
    zParam(idParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { id } = c.req.valid('param');
      const hubId = await resolveHubId(session.user.id);
      const [existing] = await db
        .select({ date: dailyPlanItem.date })
        .from(dailyPlanItem)
        .where(and(eq(dailyPlanItem.id, id), eq(dailyPlanItem.hubId, hubId)))
        .limit(1);
      if (!existing) throw new NotFoundError('Daily plan item not found');
      await requireLegacyPlanMutation(db, hubId, existing.date);
      const deleted = await db
        .delete(dailyPlanItem)
        .where(and(eq(dailyPlanItem.id, id), eq(dailyPlanItem.hubId, hubId)))
        .returning();
      const row = deleted[0];
      if (!row) throw new NotFoundError('Daily plan item not found');
      return ok(c, DailyPlanItemOut, toOut(row));
    },
  );

export default dailyPlan;
