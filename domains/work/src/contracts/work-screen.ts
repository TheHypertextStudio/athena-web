/**
 * What a work template adds to the screen of the work it creates.
 *
 * @remarks
 * A template version carries a {@link WorkScreen}; the values a person enters on that screen live on
 * the work item. The two are separate so that changing an item's template never erases a number
 * someone typed. Screens apply to Initiatives, the only kind with several Projects to weigh.
 */
import { ActorId, OrganizationId } from '@docket/identity-access/ids';
import { z } from 'zod';

import { ProjectId, TaskId } from '../ids';
import { Health } from './capability';
import { DateResolution } from '../planning-timeframe';

/** How a measured amount is written: an amount of money or a plain count. */
export const WorkMeasureFormat = z.enum(['money', 'number']);
/** Measured-amount format value. */
export type WorkMeasureFormat = z.infer<typeof WorkMeasureFormat>;

/** The one amount a kind of work is judged by, such as money raised. */
export const WorkMeasure = z.strictObject({
  /** What has been counted so far, such as "Raised". */
  label: z.string().trim().min(1).max(24),
  format: WorkMeasureFormat,
});
/** Measured-amount definition value. */
export type WorkMeasure = z.infer<typeof WorkMeasure>;

/** The screen a template gives the work created from it. */
export const WorkScreen = z.strictObject({
  /** What the target date means for this kind of work, such as "Launch date". */
  dateLabel: z.string().trim().min(1).max(24),
  measure: WorkMeasure.nullable().default(null),
});
/** Template screen value. */
export type WorkScreen = z.infer<typeof WorkScreen>;

const amount = z.number().min(0).max(1_000_000_000_000);

/** Progress a person records against a goal amount. */
export const WorkGoal = z.strictObject({
  current: amount.describe('The amount reached so far.'),
  target: amount.positive().describe('The amount to reach.'),
  currency: z
    .string()
    .regex(/^[A-Z]{3}$/)
    .nullable()
    .default(null)
    .describe('ISO 4217 currency code for money, or null for a count.'),
});
/** Recorded goal value. */
export type WorkGoal = z.infer<typeof WorkGoal>;

/** One Project's standing within its Initiative. */
export const InitiativeReadinessProject = z.object({
  id: ProjectId,
  organizationId: OrganizationId,
  name: z.string(),
  status: z.string(),
  health: Health.nullable(),
  targetDate: z.string().nullable(),
  targetDateResolution: DateResolution.nullable(),
  targetDateFiscalYearStartMonth: z.number().int().min(0).max(11).nullable(),
  lead: z.object({ actorId: ActorId, displayName: z.string() }).nullable(),
  tasks: z.object({
    total: z.number().int().min(0),
    completed: z.number().int().min(0),
  }),
  nextTask: z
    .object({ id: TaskId, title: z.string(), dueDate: z.string().nullable() })
    .nullable()
    .describe('The open Task due soonest that the caller may see, or null when none is open.'),
});
/** Project standing value. */
export type InitiativeReadinessProject = z.infer<typeof InitiativeReadinessProject>;

/** The Projects an Initiative depends on, soonest target date first. */
export const InitiativeReadinessOut = z.object({
  projects: z.array(InitiativeReadinessProject),
});
/** Initiative readiness value. */
export type InitiativeReadinessOut = z.infer<typeof InitiativeReadinessOut>;
