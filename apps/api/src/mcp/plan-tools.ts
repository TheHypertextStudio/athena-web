/**
 * `@docket/api` — `brief` and `plan_day`: what needs me, and what I'm doing about it today.
 *
 * @remarks
 * These are the two questions a chief of staff is actually for, and neither was answerable in one
 * call. "What needs my attention?" took four — approvals, blocked, due, inbox — each with its own
 * filters and none of them ranked against the others. Committing to a day took one call per task,
 * with no way to reorder, timebox, or tick anything off.
 *
 * `brief` is backed by the same builder the Hub Today screen uses, so the agent and the app answer
 * the question identically rather than drifting into two definitions of "needs attention".
 *
 * `plan_day` is one call that reads and edits, because a plan is revised in the same breath it is
 * read — "move the review after lunch and drop the third one" should not be three round trips.
 *
 * It also *builds* a day rather than only recording one. With `autoPlan`, the day is produced
 * deterministically by {@link planDay}: the caller's tasks for the day are ordered by a
 * topological sort of the dependency graph — the same `task_dependency` relation the canvas at
 * `/v1/orgs/:orgId/graph` draws — with priority breaking ties only within what dependencies
 * permit, then timeboxed into availability that has already had protected time and everything on
 * the calendar removed. Auto-planning runs *before* the edits, which is what keeps this an added
 * capability rather than a replaced one: the planner proposes, and a hand edit in the same call
 * still wins.
 */
import { satisfies } from '@docket/authz';
import { actor, dailyPlanDay, dailyPlanItem, db, hub, task } from '@docket/db';
import { and, asc, eq, inArray, isNull, max } from 'drizzle-orm';
import { z } from 'zod';

import { NotFoundError, ValidationError } from '../error';
import { resourceAccessKey, resolveResourceAccess } from '../permissions/resource-access';
import { buildDayRead } from '../routes/daily-plan-day-read';
import { buildHubNeedsYou } from '../routes/hub-needs-you';
import { buildHubTodayPayload } from '../routes/hub-today';
import { buildTaskViewFilter, type ViewableTaskParts } from '../routes/task-helpers';
import { requireLegacyPlanMutation } from '../services/scheduling/daily-plan-compatibility';
import { loadDayCandidates, loadDependencyEdges } from '../services/scheduling/day-plan-repository';
import { planDay } from '../services/scheduling/day-planner';
import { buildHubSince } from '../services/hub-since';
import { loadDayBlocks, loadSchedulingPreferences } from '../services/scheduling/repository';
import type { McpActor, McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { planningPatterns, recordEditEvent } from './plan-patterns';
import { runCanonicalPlanDay } from './plan-day-canonical';
import { WIDGET, widgetMeta } from './apps';
import { authorize, jsonResult, runTool, scopedActor } from './result';
import { DeferralReason } from '../services/task-deferral';
import { requireScope } from './scope';
import { orgIdParam } from './tools-shared';

/** One edit to a day's plan. */
const PlanEdit = z.object({
  action: z
    .enum(['add', 'remove', 'complete', 'reopen', 'timebox', 'reorder'])
    .describe('What to do with this task on this day.'),
  taskId: z.string().min(1).describe('The task, by id.'),
  sort: z.number().int().min(0).optional().describe('Position for reorder.'),
  startsAt: z.iso.datetime().optional().describe('Timebox start for timebox.'),
  endsAt: z.iso.datetime().optional().describe('Timebox end for timebox.'),
});
/** One edit to a day's plan. */
export type PlanEdit = z.infer<typeof PlanEdit>;

interface PlanUnplacedRow {
  readonly taskId: string;
  readonly title: string;
  readonly reason: string;
}

interface PlanItemRow {
  readonly taskId: string;
  readonly title: string;
  readonly status: string;
  readonly sort: number;
  readonly startsAt?: string;
  readonly endsAt?: string;
}

/**
 * Resolve the caller's Hub, which is where a daily plan lives.
 *
 * @remarks
 * The plan is a personal, cross-org surface keyed to a human's Hub. An agent principal has no Hub,
 * so it cannot plan into one — reported as not-found rather than forbidden, since from the agent's
 * side the thing genuinely does not exist.
 *
 * @param ctx - The authenticated caller.
 * @returns the Hub id and the user it belongs to.
 * @throws {NotFoundError} When the caller is an agent, or has no Hub yet.
 */
export async function callerHub(ctx: McpContext): Promise<{ hubId: string; userId: string }> {
  if (ctx.principal.kind === 'agent') throw new NotFoundError('Hub not found');
  const rows = await db
    .select({ id: hub.id })
    .from(hub)
    .where(eq(hub.userId, ctx.principal.userId))
    .limit(1);
  const row = rows[0];
  if (!row) throw new NotFoundError('Hub not found');
  return { hubId: row.id, userId: ctx.principal.userId };
}

/** The most Needs you items the brief carries; the app's queue has the rest. */
const BRIEF_NEEDS_YOU = 20;
/** The most Since stories the brief carries. */
const BRIEF_CHANGED = 5;

/** What `brief` returns: the day, plus the app's own Needs you and Since reads. */
const BriefOutput = {
  date: z.string(),
  plan: z.array(z.unknown()).describe('What the caller committed to for the day.'),
  calendar: z.array(z.unknown()).describe('Meetings and events on the day.'),
  needsAttention: z
    .object({
      approvals: z
        .array(z.unknown())
        .describe('The Tasks behind `needsYou`; act on the items in `needsYou`.'),
      blocked: z.array(z.unknown()).describe('Their work that something else is holding up.'),
      dueToday: z.array(z.unknown()).describe('Their work due on the day.'),
      inbox: z.number().int().describe('How many unread inbox items.'),
    })
    .describe('The four things that can be waiting on a person.'),
  needsYou: z
    .array(z.unknown())
    .describe(
      'Agent decisions (`kind: decision`) and questions (`kind: question`) waiting on the caller, in the same order as the app; act on either with manage_session.',
    ),
  changed: z
    .array(z.unknown())
    .describe(
      'What changed for the caller since they last looked, one story per subject, most consequential first, at most five.',
    ),
};

/**
 * The brief: the day plan, plus the same Needs you and Since reads the app shows, so an assistant
 * and a person never get two answers to "what is waiting" or "what changed". Reading marks
 * nothing read.
 */
async function readBrief(userId: string, date: string): Promise<Record<string, unknown>> {
  const [today, needsYou, since] = await Promise.all([
    buildHubTodayPayload(userId, date),
    buildHubNeedsYou(userId, BRIEF_NEEDS_YOU),
    buildHubSince(userId, BRIEF_CHANGED, new Date()),
  ]);
  return { ...today, needsYou: needsYou.items, changed: since.items };
}

const PlanDayInputShape = {
  orgId: orgIdParam.optional(),
  date: z.iso.date().describe('The day, as YYYY-MM-DD.'),
  mode: z.enum(['read', 'propose', 'save_draft', 'confirm', 'defer', 'undo_defer']).optional(),
  availableHours: z.number().positive().max(24).optional(),
  expectedRevision: z.number().int().nonnegative().optional(),
  resumeStep: z.enum(['review_yesterday', 'plan_today', 'review_plan']).optional(),
  draft: z.record(z.string(), z.unknown()).optional(),
  defer: z
    .object({
      taskId: z.string().min(1),
      organizationId: z.string().min(1).optional(),
      targetDate: z.iso.date().optional(),
      reason: z.union([DeferralReason, z.string().min(1).max(1000)]).optional(),
    })
    .optional(),
  autoPlan: z.boolean().optional(),
  edits: z.array(PlanEdit).optional(),
};

type PlanDayInput = z.infer<z.ZodObject<typeof PlanDayInputShape>>;

async function executeLegacyPlanDay(ctx: McpContext, input: PlanDayInput) {
  const writes = input.autoPlan === true || (input.edits?.length ?? 0) > 0;
  requireScope(ctx.scopes, writes ? 'work:write' : 'work:read');
  const { hubId, userId } = await callerHub(ctx);
  if (!input.orgId) {
    if (writes) {
      throw new ValidationError([
        { path: ['orgId'], message: 'orgId is required for autoPlan or edits.' },
      ]);
    }
    const [dayRow] = await db
      .select()
      .from(dailyPlanDay)
      .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, input.date)))
      .limit(1);
    return jsonResult({
      date: input.date,
      items: await readDay(hubId, userId, input.date),
      day: await buildDayRead(userId, hubId, input.date, dayRow),
      applied: 0,
      autoPlanned: 0,
      unplaced: [],
      planning: await planningPatterns(userId, hubId),
    });
  }
  const actorCtx = await scopedActor(ctx, input.orgId, writes ? 'work:write' : 'work:read');
  await authorize(actorCtx, 'view', { kind: 'organization', id: input.orgId, orgId: input.orgId });
  const needsLegacyGate =
    input.autoPlan === true ||
    (input.edits ?? []).some(
      (edit) => edit.action === 'add' || edit.action === 'remove' || edit.action === 'timebox',
    );
  if (needsLegacyGate) await requireLegacyPlanMutation(db, hubId, input.date);
  const auto =
    input.autoPlan === true
      ? await autoPlanDay({
          hubId,
          userId,
          orgId: input.orgId,
          actorId: actorCtx.actorId,
          date: input.date,
        })
      : { autoPlanned: 0, unplaced: [] };
  let applied = 0;
  if (input.edits && input.edits.length > 0) {
    const canViewEditedTask = await buildTaskViewFilter(input.orgId, actorCtx.actorId);
    for (const edit of input.edits) {
      if (await applyEdit(hubId, actorCtx, input.date, edit, canViewEditedTask)) {
        applied += 1;
        await recordEditEvent({ hubId, userId, orgId: input.orgId, date: input.date, edit });
      }
    }
  }
  const [dayRow] = await db
    .select()
    .from(dailyPlanDay)
    .where(and(eq(dailyPlanDay.hubId, hubId), eq(dailyPlanDay.date, input.date)))
    .limit(1);
  return jsonResult({
    date: input.date,
    items: await readDay(hubId, userId, input.date),
    day: await buildDayRead(userId, hubId, input.date, dayRow),
    applied,
    autoPlanned: auto.autoPlanned,
    unplaced: auto.unplaced,
    planning: await planningPatterns(userId, hubId),
  });
}

/** Register `brief` and `plan_day` on `server`. */
export function registerPlanTools(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'brief',
    {
      title: 'Brief',
      description:
        "Read the day plan, what needs the caller's decision, what changed for them, blockers, due work and Inbox across workspaces. Start here to choose work.\n\nRead the caller's day plan, the decisions, agent questions and agent work to review waiting on them (the same Needs you queue as the app), the stories that changed for them since they last looked, blockers, due work and unread Inbox across all their workspaces. Start here when asked what to work on or what is going on. Reading does not mark anything read.",
      inputSchema: {
        date: z.iso
          .date()
          .describe('The day to brief on, as `YYYY-MM-DD`. Ask the caller rather than guessing.'),
      },
      outputSchema: BriefOutput,
      annotations: {
        readOnlyHint: true,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        if (ctx.principal.kind === 'agent') throw new NotFoundError('Hub not found');
        return jsonResult(await readBrief(ctx.principal.userId, input.date));
      }),
  );

  server.registerTool(
    'plan_day',
    {
      title: 'Plan a day',
      description:
        'Read, propose, save draft, confirm, defer, or edit a day plan. Legacy edits on accepted days return accepted_plan_requires_revision.\n\nUse mode for canonical daily planning (`read`, `propose`, `save_draft`, `confirm`, `defer`, `undo_defer`) across workspaces. Pass availableHours to cap proposed minutes. Omit mode for legacy org-scoped read/autoPlan/edits.',
      inputSchema: PlanDayInputShape,
      outputSchema: z.record(z.string(), z.unknown()),
      _meta: widgetMeta(WIDGET.plan),
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(() =>
        input.mode !== undefined
          ? runCanonicalPlanDay(ctx, input, callerHub, readDay)
          : executeLegacyPlanDay(ctx, input),
      ),
  );
}

/**
 * Build a day from priority, dependencies and real availability, and persist it.
 *
 * @remarks
 * The seam between the two scheduling systems that had never been connected. Availability comes
 * from the same `scheduling_preference` the week planner uses, so protected time is unreachable
 * here for exactly the reason it is unreachable there — it is removed before a pool exists. The
 * blocks the week planner already placed are read as **busy**, so an auto-planned day fits into
 * the week rather than on top of it.
 *
 * Ordering and placement are delegated whole to the pure {@link planDay}; everything this
 * function does is I/O. That split is what lets "the same inputs produce the same day" be a
 * property test rather than an integration test.
 *
 * Persistence is an upsert, never a wipe: a task already on the day keeps its row (and so its
 * `status` — a completed task stays completed) and is re-sequenced and re-timeboxed in place. A
 * task the planner could not fit has its stale timebox cleared rather than left pointing at a
 * slot that no longer exists.
 *
 * @param input - Whose day, which day, and in which organization.
 * @returns how many tasks were placed, and what could not be.
 */
async function autoPlanDay(input: {
  hubId: string;
  userId: string;
  orgId: string;
  actorId: string;
  date: string;
}): Promise<{ autoPlanned: number; unplaced: PlanUnplacedRow[] }> {
  const preferences = await loadSchedulingPreferences(db, input.hubId);
  const candidateRows = await loadDayCandidates(db, {
    orgId: input.orgId,
    actorId: input.actorId,
    hubId: input.hubId,
    date: input.date,
    timezone: preferences.timezone,
  });
  if (candidateRows.length === 0) return { autoPlanned: 0, unplaced: [] };
  // `loadDayCandidates` intentionally answers a scheduling question, not an authorization one.
  // Before it becomes a mutation input, resolve all candidates in one batch: a plan row is still
  // a task edit, so an active human needs current task-level `contribute`, not merely a write
  // token or a non-cascading grant on the organization root.
  const candidateAccess = await resolveResourceAccess(
    input.userId,
    candidateRows.map((candidate) => ({
      organizationId: candidate.organizationId,
      kind: 'task' as const,
      id: candidate.taskId,
    })),
  );
  const candidates = candidateRows.filter((candidate) => {
    const effectiveCapability = candidateAccess.get(
      resourceAccessKey({
        organizationId: candidate.organizationId,
        kind: 'task',
        id: candidate.taskId,
      }),
    )?.effectiveCapability;
    return effectiveCapability !== null && effectiveCapability !== undefined
      ? satisfies(effectiveCapability, 'contribute')
      : false;
  });
  if (candidates.length === 0) return { autoPlanned: 0, unplaced: [] };

  const edges = await loadDependencyEdges(
    db,
    input.orgId,
    candidates.map((c) => c.taskId),
  );
  // Everything already on the calendar for the day — the week planner's own blocks included.
  const busy = (await loadDayBlocks(db, input.userId, input.date, preferences.timezone)).map(
    (b) => ({ start: b.start, end: b.end }),
  );

  const result = planDay({
    date: input.date,
    timezone: preferences.timezone,
    windows: preferences.windows,
    busy,
    candidates,
    edges,
  });

  // Hub-wide for the date, because that is the grain the plan is stored at. `plan_day` is
  // org-scoped by its own signature, so a row belonging to another organization is left exactly
  // as it was — it is not this call's to re-sequence. Its `sort` can then tie with one this run
  // assigns, which `readDay` already breaks by `createdAt`, so the day stays stably ordered.
  const existing = new Map(
    (
      await db
        .select({ id: dailyPlanItem.id, refTaskId: dailyPlanItem.refTaskId })
        .from(dailyPlanItem)
        .where(and(eq(dailyPlanItem.hubId, input.hubId), eq(dailyPlanItem.date, input.date)))
    ).map((row) => [row.refTaskId, row.id]),
  );

  let placed = 0;
  for (const item of result.items) {
    const timebox = {
      timeboxStartsAt: item.start === null ? null : new Date(item.start),
      timeboxEndsAt: item.end === null ? null : new Date(item.end),
    };
    if (item.start !== null) placed += 1;

    const rowId = existing.get(item.taskId);
    if (rowId === undefined) {
      await db.insert(dailyPlanItem).values({
        hubId: input.hubId,
        refOrganizationId: item.organizationId,
        refTaskId: item.taskId,
        date: input.date,
        sort: item.sort,
        ...timebox,
      });
      continue;
    }
    await db
      .update(dailyPlanItem)
      .set({ sort: item.sort, ...timebox })
      .where(eq(dailyPlanItem.id, rowId));
  }

  return {
    autoPlanned: placed,
    unplaced: result.unplaced.map((u) => ({
      taskId: u.taskId,
      title: u.title,
      reason: u.reason,
    })),
  };
}

/**
 * Apply one edit to a day.
 *
 * @param hubId - The caller's Hub.
 * @param actorCtx - The caller's authenticated actor in the task's organization.
 * @param date - The day being planned.
 * @param edit - The edit.
 * @param canViewTask - The caller's current bulk visibility predicate for this organization.
 * @returns whether anything actually changed.
 */
function editValidationError(message: string, input: string): ValidationError {
  return new ValidationError(new z.ZodError([{ code: 'custom', path: ['edits'], message, input }]));
}

async function applyExistingEdit(
  edit: PlanEdit,
  where: ReturnType<typeof and>,
  existing: { id: string; status: string },
): Promise<boolean> {
  if (edit.action === 'remove') {
    await db.delete(dailyPlanItem).where(where);
    return true;
  }
  if (edit.action === 'complete') {
    if (existing.status === 'done') return false;
    await db.update(dailyPlanItem).set({ status: 'done' }).where(where);
    return true;
  }
  if (edit.action === 'reopen') {
    if (existing.status === 'planned') return false;
    await db.update(dailyPlanItem).set({ status: 'planned' }).where(where);
    return true;
  }
  if (edit.action === 'reorder') {
    if (edit.sort === undefined) throw editValidationError('reorder requires sort.', edit.taskId);
    await db.update(dailyPlanItem).set({ sort: edit.sort }).where(where);
    return true;
  }
  if (edit.startsAt === undefined || edit.endsAt === undefined) {
    throw editValidationError('A timebox needs both startsAt and endsAt.', edit.taskId);
  }
  await db
    .update(dailyPlanItem)
    .set({ timeboxStartsAt: new Date(edit.startsAt), timeboxEndsAt: new Date(edit.endsAt) })
    .where(where);
  return true;
}

async function applyEdit(
  hubId: string,
  actorCtx: McpActor,
  date: string,
  edit: PlanEdit,
  canViewTask: (task: ViewableTaskParts) => boolean,
): Promise<boolean> {
  const orgId = actorCtx.orgId;
  const [taskRow] = await db
    .select({
      id: task.id,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      visibility: task.visibility,
    })
    .from(task)
    .where(and(eq(task.id, edit.taskId), eq(task.organizationId, orgId), isNull(task.archivedAt)))
    .limit(1);
  if (!taskRow || !canViewTask(taskRow)) throw new NotFoundError('Task not found');
  await authorize(actorCtx, 'contribute', { kind: 'task', id: taskRow.id, orgId });

  const where = and(
    eq(dailyPlanItem.hubId, hubId),
    eq(dailyPlanItem.refOrganizationId, orgId),
    eq(dailyPlanItem.refTaskId, edit.taskId),
    eq(dailyPlanItem.date, date),
  );
  const [existing] = await db
    .select({ id: dailyPlanItem.id, status: dailyPlanItem.status })
    .from(dailyPlanItem)
    .where(where)
    .limit(1);
  if (edit.action === 'add') {
    if (existing) return false;
    const [top] = await db
      .select({ highest: max(dailyPlanItem.sort) })
      .from(dailyPlanItem)
      .where(and(eq(dailyPlanItem.hubId, hubId), eq(dailyPlanItem.date, date)));
    await db.insert(dailyPlanItem).values({
      hubId,
      refOrganizationId: orgId,
      refTaskId: edit.taskId,
      date,
      sort: (top?.highest ?? 0) + 1,
    });
    return true;
  }
  if (!existing) {
    if (edit.action === 'reorder' || edit.action === 'timebox') {
      throw new NotFoundError('That task is not on this day’s plan');
    }
    return false;
  }
  return applyExistingEdit(edit, where, existing);
}

/**
 * Read a day's plan, in order.
 *
 * @remarks
 * Ordered by `sort` then `createdAt`, so two items that somehow share a position still come back
 * the same way every time — an unstable plan is worse than a wrong one.
 *
 * @param hubId - The caller's Hub.
 * @param userId - The caller whose active organization memberships authorize each plan row.
 * @param date - The day.
 * @returns the plan lines, with titles resolved.
 */
async function readDay(hubId: string, userId: string, date: string): Promise<PlanItemRow[]> {
  const rows = await db
    .select()
    .from(dailyPlanItem)
    .where(and(eq(dailyPlanItem.hubId, hubId), eq(dailyPlanItem.date, date)))
    .orderBy(asc(dailyPlanItem.sort), asc(dailyPlanItem.createdAt));
  if (rows.length === 0) return [];

  const taskIds = [...new Set(rows.map((row) => row.refTaskId))];
  const organizationIds = [...new Set(rows.map((row) => row.refOrganizationId))];
  const tasks = await db
    .select({
      id: task.id,
      organizationId: task.organizationId,
      title: task.title,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: task.programId,
      visibility: task.visibility,
    })
    .from(task)
    .where(
      and(
        inArray(task.id, taskIds),
        inArray(task.organizationId, organizationIds),
        isNull(task.archivedAt),
      ),
    );
  const tasksByOrganization = new Map<string, Map<string, (typeof tasks)[number]>>();
  for (const taskRow of tasks) {
    let tasksInOrganization = tasksByOrganization.get(taskRow.organizationId);
    if (!tasksInOrganization) {
      tasksInOrganization = new Map();
      tasksByOrganization.set(taskRow.organizationId, tasksInOrganization);
    }
    tasksInOrganization.set(taskRow.id, taskRow);
  }

  // A Hub is cross-organization, so one target-org authorization at the tool boundary cannot
  // authorize every retained pointer. Build one canonical visibility predicate per active human
  // membership and use the pointer's stored organization as the lookup boundary.
  const callerActors = await db
    .select({ organizationId: actor.organizationId, actorId: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.userId, userId),
        inArray(actor.organizationId, organizationIds),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    );
  const canViewByOrganization = new Map(
    await Promise.all(
      callerActors.map(
        async (caller) =>
          [
            caller.organizationId,
            await buildTaskViewFilter(caller.organizationId, caller.actorId),
          ] as const,
      ),
    ),
  );

  return rows.flatMap((row) => {
    const taskRow = tasksByOrganization.get(row.refOrganizationId)?.get(row.refTaskId);
    const canViewTask = canViewByOrganization.get(row.refOrganizationId);
    if (!taskRow || canViewTask?.(taskRow) !== true) return [];
    return [
      {
        taskId: row.refTaskId,
        title: taskRow.title,
        status: row.status,
        sort: row.sort,
        ...(row.timeboxStartsAt ? { startsAt: row.timeboxStartsAt.toISOString() } : {}),
        ...(row.timeboxEndsAt ? { endsAt: row.timeboxEndsAt.toISOString() } : {}),
      },
    ];
  });
}
