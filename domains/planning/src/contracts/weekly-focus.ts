/** A person's chosen outcomes for one week, across their workspaces. */
import { z } from 'zod';

/** One outcome with a visible end condition. */
export const WeeklyObjective = z.object({
  id: z.string().min(1),
  organizationId: z.string().min(1),
  title: z.string().trim().min(1).max(120),
  doneWhen: z.string().trim().min(1).max(240),
});
/** One outcome value. */
export type WeeklyObjective = z.infer<typeof WeeklyObjective>;

/** The editable set of outcomes. */
export const WeeklyFocusDraft = z.object({
  objectives: z.array(WeeklyObjective).min(1).max(4),
});
/** An editable set of outcomes. */
export type WeeklyFocusDraft = z.infer<typeof WeeklyFocusDraft>;

/** A version the person explicitly accepted. */
export const AcceptedWeeklyFocus = z.object({
  version: z.number().int().positive(),
  acceptedAt: z.iso.datetime(),
  focus: WeeklyFocusDraft,
});
/** An accepted version. */
export type AcceptedWeeklyFocus = z.infer<typeof AcceptedWeeklyFocus>;

/** A person-confirmed check-in, distinct from measured task completion. */
export const WeeklyObjectiveCheckIn = z.object({
  objectiveId: z.string(),
  status: z.enum(['on_track', 'at_risk', 'done']),
  updatedAt: z.iso.datetime(),
});
/** A check-in value. */
export type WeeklyObjectiveCheckIn = z.infer<typeof WeeklyObjectiveCheckIn>;

/** A workspace the person can choose for an outcome. */
export const WeeklyFocusWorkspace = z.object({
  id: z.string(),
  name: z.string(),
  isPersonal: z.boolean(),
});
/** A workspace choice. */
export type WeeklyFocusWorkspace = z.infer<typeof WeeklyFocusWorkspace>;

/** The saved focus, accepted history, and current self-reported progress. */
export const WeeklyFocusOut = z.object({
  weekStartDate: z.iso.date(),
  timezone: z.string(),
  revision: z.number().int().nonnegative(),
  draft: WeeklyFocusDraft.nullable(),
  accepted: z.array(AcceptedWeeklyFocus),
  checkIns: z.array(WeeklyObjectiveCheckIn),
  workspaces: z.array(WeeklyFocusWorkspace),
});
/** The focus read value. */
export type WeeklyFocusOut = z.infer<typeof WeeklyFocusOut>;

/** A revision-checked draft save. */
export const SaveWeeklyFocusInput = z.object({
  weekStartDate: z.iso.date(),
  expectedRevision: z.number().int().nonnegative(),
  draft: WeeklyFocusDraft,
});

/** A revision-checked acceptance of the saved draft. */
export const AcceptWeeklyFocusInput = z.object({
  weekStartDate: z.iso.date(),
  expectedRevision: z.number().int().positive(),
});

/** A person-confirmed progress update for an accepted objective. */
export const CheckInWeeklyObjectiveInput = z.object({
  weekStartDate: z.iso.date(),
  expectedRevision: z.number().int().positive(),
  objectiveId: z.string(),
  status: WeeklyObjectiveCheckIn.shape.status,
});
