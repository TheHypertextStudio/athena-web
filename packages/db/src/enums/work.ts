/**
 * `@docket/db` — Work hierarchy, status sets, priorities, planning resolution,
 * estimation scales, daily plans, saved views, and work templates enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * The canonical category every workspace-defined status maps onto.
 *
 * @remarks
 * Fixed and not user-definable. A workspace names, describes, orders, and counts its own
 * statuses; each one declares which of these five it behaves as, and the category is what
 * carries meaning outside the workspace that named it. Status glyphs, cross-team grouping,
 * progress, capacity, and every integration mapping read the category — never the key.
 *
 * Mirrors `WorkStatusCategory` in `domain packages`, the one declaration of the union.
 */
export const workStatusCategory = pgEnum('work_status_category', [
  'backlog',
  'unstarted',
  'started',
  'completed',
  'canceled',
]);

/**
 * The kinds of work that carry a workspace-defined status set.
 *
 * @remarks
 * Cycles are absent deliberately: a Cycle's status follows its window rather than a choice
 * anyone makes, so there is nothing for a workspace to configure.
 */
export const workStatusEntity = pgEnum('work_status_entity', [
  'task',
  'project',
  'program',
  'initiative',
]);

/**
 * Initiative (theme) status.
 *
 * @deprecated Initiative status is now a key into the workspace's `work_status` set. Retained
 * only so drizzle-kit does not emit a `DROP TYPE` before the follow-up migration drops it.
 */
export const initiativeStatus = pgEnum('initiative_status', [
  'proposed',
  'active',
  'completed',
  'canceled',
]);

/** Initiative priority. */
export const initiativePriority = pgEnum('initiative_priority', ['none', 'low', 'medium', 'high']);

/** Expected interval between Initiative updates. */
export const initiativeUpdateCadence = pgEnum('initiative_update_cadence', [
  'weekly',
  'biweekly',
  'monthly',
  'quarterly',
  'none',
]);

/**
 * Program status.
 *
 * @deprecated Program status is now a key into the workspace's `work_status` set, which also
 * lets a Program reach an end — a Program usually runs on, and now it can also finish. Retained
 * only so drizzle-kit does not emit a `DROP TYPE` before the follow-up migration drops it.
 */
export const programStatus = pgEnum('program_status', ['active', 'paused', 'archived']);

/**
 * Project status (bounded effort lifecycle).
 *
 * @deprecated Project status is now a key into the workspace's `work_status` set. Retained
 * only so drizzle-kit does not emit a `DROP TYPE` before the follow-up migration drops it.
 */
export const projectStatus = pgEnum('project_status', [
  'planned',
  'active',
  'completed',
  'canceled',
]);

/** Cycle (team cadence) status. */
export const cycleStatus = pgEnum('cycle_status', ['upcoming', 'active', 'completed']);

/** Judgment-based health for Projects/Programs/Initiatives. */
export const health = pgEnum('health', ['on_track', 'at_risk', 'off_track']);

/** Linear-compatible resolution metadata for broad Project and Initiative planning dates. */
export const planningDateResolution = pgEnum('planning_date_resolution', [
  'month',
  'quarter',
  'halfYear',
  'year',
]);

/** Task priority. */
export const taskPriority = pgEnum('task_priority', ['none', 'urgent', 'high', 'medium', 'low']);

/**
 * The workspace-wide task-estimation scale — which set of point values `task.estimate` is
 * chosen from, mirroring Linear's per-workspace estimate setting.
 *
 * @remarks
 * `none` turns estimation off entirely (no picker renders; existing `estimate` values are left
 * alone but nothing new can be set). The other four each map to a fixed, ordered set of point
 * values — see `ESTIMATION_SCALES` in `domain packages`, the single source of truth both the
 * settings picker and the task estimate picker read from.
 */
export const estimationScale = pgEnum('estimation_scale', [
  'none',
  'exponential',
  'fibonacci',
  'linear',
  't_shirt',
]);

/** Status of a Hub daily-plan item. */
export const dailyPlanItemStatus = pgEnum('daily_plan_item_status', ['planned', 'done']);

/** Saved-view sharing scope (frozen addition). Reused by `template.scope`. */
export const viewScope = pgEnum('view_scope', ['personal', 'team', 'organization']);

/**
 * The entity kinds a template may pre-fill (frozen addition).
 *
 * @remarks
 * Only the four kinds with a create composer and a document body to seed. A Cycle is a date
 * window and a Team is structural, so neither has a draft worth storing.
 */
export const templateTargetType = pgEnum('template_target_type', [
  'task',
  'project',
  'initiative',
  'program',
]);
