/**
 * `@docket/api` — person-owned weekly focus service backing REST and MCP.
 */
import { actor, db, hub, organization, weeklyFocusWeek } from '@docket/db';
import type {
  AcceptWeeklyFocusInput,
  CheckInWeeklyObjectiveInput,
  SaveWeeklyFocusInput,
  WeeklyFocusOut,
} from '@docket/planning/weekly-focus-contract';
import { weekStartOf } from '@docket/planning/zoned-time';
import { and, eq, isNull, sql } from 'drizzle-orm';
import type { z } from 'zod';

import { ConflictError, NotFoundError } from '../error';
import { loadSchedulingPreferences } from './scheduling/repository';

function requireMonday(date: string): void {
  if (weekStartOf(date) !== date) throw new ConflictError('The week must start on Monday');
}

async function weeklyScope(
  userId: string,
): Promise<{ hubId: string; workspaces: { id: string; name: string; isPersonal: boolean }[] }> {
  const [person] = await db.select({ id: hub.id }).from(hub).where(eq(hub.userId, userId)).limit(1);
  if (!person) throw new NotFoundError('Hub not found');
  const workspaces = await db
    .select({ id: organization.id, name: organization.name, isPersonal: organization.isPersonal })
    .from(actor)
    .innerJoin(organization, eq(actor.organizationId, organization.id))
    .where(
      and(
        eq(actor.userId, userId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
        isNull(organization.archivedAt),
      ),
    )
    .orderBy(organization.name);
  return {
    hubId: person.id,
    workspaces: [...new Map(workspaces.map((item) => [item.id, item])).values()],
  };
}

async function requireWeeklyOrgs(userId: string, organizationIds: string[]): Promise<string> {
  const person = await weeklyScope(userId);
  const allowed = new Set(person.workspaces.map((workspace) => workspace.id));
  if (organizationIds.some((id) => !allowed.has(id))) {
    throw new NotFoundError('Workspace not found');
  }
  return person.hubId;
}

/** Read a week's objectives, acceptance history, check-ins, and accessible workspaces. */
export async function readWeeklyFocus(
  userId: string,
  weekStartDate: string,
): Promise<z.input<typeof WeeklyFocusOut>> {
  requireMonday(weekStartDate);
  const person = await weeklyScope(userId);
  const [row] = await db
    .select()
    .from(weeklyFocusWeek)
    .where(
      and(
        eq(weeklyFocusWeek.hubId, person.hubId),
        eq(weeklyFocusWeek.weekStartDate, weekStartDate),
      ),
    )
    .limit(1);
  const preferences = await loadSchedulingPreferences(db, person.hubId);
  return {
    weekStartDate,
    timezone: preferences.timezone,
    revision: row?.revision ?? 0,
    draft: row?.draft ?? null,
    accepted: row?.accepted ?? [],
    checkIns: row?.checkIns ?? [],
    workspaces: person.workspaces,
  };
}

/** Save a draft set of weekly objectives against the expected revision. */
export async function saveWeeklyFocusDraft(
  userId: string,
  input: z.infer<typeof SaveWeeklyFocusInput>,
): Promise<z.input<typeof WeeklyFocusOut>> {
  requireMonday(input.weekStartDate);
  const ids = input.draft.objectives.map((item) => item.id);
  if (new Set(ids).size !== ids.length) {
    throw new ConflictError('Objectives must have distinct ids');
  }
  const hubId = await requireWeeklyOrgs(
    userId,
    input.draft.objectives.map((item) => item.organizationId),
  );
  const saved =
    input.expectedRevision === 0
      ? await db
          .insert(weeklyFocusWeek)
          .values({
            hubId,
            weekStartDate: input.weekStartDate,
            draft: input.draft,
            revision: 1,
          })
          .onConflictDoNothing({
            target: [weeklyFocusWeek.hubId, weeklyFocusWeek.weekStartDate],
          })
          .returning({ id: weeklyFocusWeek.id })
      : await db
          .update(weeklyFocusWeek)
          .set({
            draft: input.draft,
            revision: sql`${weeklyFocusWeek.revision} + 1`,
          })
          .where(
            and(
              eq(weeklyFocusWeek.hubId, hubId),
              eq(weeklyFocusWeek.weekStartDate, input.weekStartDate),
              eq(weeklyFocusWeek.revision, input.expectedRevision),
            ),
          )
          .returning({ id: weeklyFocusWeek.id });
  if (saved.length === 0)
    throw new ConflictError('The weekly focus changed before saving', 'changed_elsewhere');
  return readWeeklyFocus(userId, input.weekStartDate);
}

/** Accept the current weekly focus draft as the next accepted version. */
export async function acceptWeeklyFocus(
  userId: string,
  input: z.infer<typeof AcceptWeeklyFocusInput>,
): Promise<z.input<typeof WeeklyFocusOut>> {
  requireMonday(input.weekStartDate);
  const hubId = (await weeklyScope(userId)).hubId;
  const [row] = await db
    .select()
    .from(weeklyFocusWeek)
    .where(
      and(eq(weeklyFocusWeek.hubId, hubId), eq(weeklyFocusWeek.weekStartDate, input.weekStartDate)),
    )
    .limit(1);
  if (!row?.draft || row.revision !== input.expectedRevision) {
    throw new ConflictError(
      'Review the latest weekly objectives before accepting',
      'changed_elsewhere',
    );
  }
  await requireWeeklyOrgs(
    userId,
    row.draft.objectives.map((item) => item.organizationId),
  );
  const next = [
    ...row.accepted,
    {
      version: row.accepted.length + 1,
      acceptedAt: new Date().toISOString(),
      focus: row.draft,
    },
  ];
  const prior = row.accepted.at(-1)?.focus.objectives ?? [];
  const checkIns = row.checkIns.filter((item) => {
    const before = prior.find((objective) => objective.id === item.objectiveId);
    const after = row.draft?.objectives.find((objective) => objective.id === item.objectiveId);
    if (!before || !after) return false;
    return (
      before.organizationId === after.organizationId &&
      before.title === after.title &&
      before.doneWhen === after.doneWhen
    );
  });
  const [saved] = await db
    .update(weeklyFocusWeek)
    .set({
      accepted: next,
      draft: null,
      checkIns,
      revision: sql`${weeklyFocusWeek.revision} + 1`,
    })
    .where(
      and(eq(weeklyFocusWeek.id, row.id), eq(weeklyFocusWeek.revision, input.expectedRevision)),
    )
    .returning({ id: weeklyFocusWeek.id });
  if (!saved)
    throw new ConflictError('The weekly focus changed before accepting', 'changed_elsewhere');
  return readWeeklyFocus(userId, input.weekStartDate);
}

/** Record a self-reported status check-in on an accepted weekly objective. */
export async function checkInWeeklyObjective(
  userId: string,
  input: z.infer<typeof CheckInWeeklyObjectiveInput>,
): Promise<z.input<typeof WeeklyFocusOut>> {
  requireMonday(input.weekStartDate);
  const hubId = (await weeklyScope(userId)).hubId;
  const [row] = await db
    .select()
    .from(weeklyFocusWeek)
    .where(
      and(eq(weeklyFocusWeek.hubId, hubId), eq(weeklyFocusWeek.weekStartDate, input.weekStartDate)),
    )
    .limit(1);
  if (!row)
    throw new ConflictError('The weekly focus changed before this check-in', 'changed_elsewhere');
  const latest = row.accepted.at(-1);
  if (row.revision !== input.expectedRevision || !latest) {
    throw new ConflictError('The weekly focus changed before this check-in', 'changed_elsewhere');
  }
  if (!latest.focus.objectives.some((item) => item.id === input.objectiveId)) {
    throw new NotFoundError('Objective not found');
  }
  const checkIns = [
    ...row.checkIns.filter((item) => item.objectiveId !== input.objectiveId),
    {
      objectiveId: input.objectiveId,
      status: input.status,
      updatedAt: new Date().toISOString(),
    },
  ];
  const [saved] = await db
    .update(weeklyFocusWeek)
    .set({ checkIns, revision: sql`${weeklyFocusWeek.revision} + 1` })
    .where(
      and(eq(weeklyFocusWeek.id, row.id), eq(weeklyFocusWeek.revision, input.expectedRevision)),
    )
    .returning({ id: weeklyFocusWeek.id });
  if (!saved)
    throw new ConflictError('The weekly focus changed before this check-in', 'changed_elsewhere');
  return readWeeklyFocus(userId, input.weekStartDate);
}
