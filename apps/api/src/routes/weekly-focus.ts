/** Person-owned weekly objectives and self-reported check-ins. */
import { actor, db, hub, organization, weeklyFocusWeek } from '@docket/db';
import {
  AcceptWeeklyFocusInput,
  CheckInWeeklyObjectiveInput,
  SaveWeeklyFocusInput,
  WeeklyFocusOut,
} from '@docket/planning/weekly-focus-contract';
import { weekStartOf } from '@docket/planning/zoned-time';
import { and, eq, isNull, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError, ConflictError, NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zQuery } from '../lib/validate';
import { loadSchedulingPreferences } from '../services/scheduling/repository';

const WeekQuery = z.object({ weekStartDate: z.iso.date() });

function requireMonday(date: string): void {
  if (weekStartOf(date) !== date) throw new ConflictError('The week must start on Monday');
}

async function scope(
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

async function read(
  userId: string,
  weekStartDate: string,
): Promise<z.input<typeof WeeklyFocusOut>> {
  const person = await scope(userId);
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

async function requireScope(userId: string, organizationIds: string[]): Promise<string> {
  const person = await scope(userId);
  const allowed = new Set(person.workspaces.map((workspace) => workspace.id));
  if (organizationIds.some((id) => !allowed.has(id)))
    throw new NotFoundError('Workspace not found');
  return person.hubId;
}

/** Weekly focus routes. Every write checks both the person and the expected revision. */
const weeklyFocus = new Hono<AppEnv>()
  .get(
    '/',
    apiDoc({ tag: 'Scheduling', summary: 'Read weekly focus', response: WeeklyFocusOut }),
    zQuery(WeekQuery),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      const { weekStartDate } = c.req.valid('query');
      requireMonday(weekStartDate);
      return ok(c, WeeklyFocusOut, await read(userId, weekStartDate));
    },
  )
  .put(
    '/draft',
    apiDoc({ tag: 'Scheduling', summary: 'Save weekly objectives', response: WeeklyFocusOut }),
    zJson(SaveWeeklyFocusInput),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      const input = c.req.valid('json');
      requireMonday(input.weekStartDate);
      const ids = input.draft.objectives.map((item) => item.id);
      if (new Set(ids).size !== ids.length)
        throw new ConflictError('Objectives must have distinct ids');
      const hubId = await requireScope(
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
      if (saved.length === 0) throw new ConflictError('The weekly focus changed before saving');
      return ok(c, WeeklyFocusOut, await read(userId, input.weekStartDate));
    },
  )
  .post(
    '/acceptances',
    apiDoc({ tag: 'Scheduling', summary: 'Accept weekly objectives', response: WeeklyFocusOut }),
    zJson(AcceptWeeklyFocusInput),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      const input = c.req.valid('json');
      requireMonday(input.weekStartDate);
      const hubId = (await scope(userId)).hubId;
      const [row] = await db
        .select()
        .from(weeklyFocusWeek)
        .where(
          and(
            eq(weeklyFocusWeek.hubId, hubId),
            eq(weeklyFocusWeek.weekStartDate, input.weekStartDate),
          ),
        )
        .limit(1);
      if (!row?.draft || row.revision !== input.expectedRevision)
        throw new ConflictError('Review the latest weekly objectives before accepting');
      await requireScope(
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
        if (!before) return false;
        if (!after) return false;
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
      if (!saved) throw new ConflictError('The weekly focus changed before accepting');
      return ok(c, WeeklyFocusOut, await read(userId, input.weekStartDate));
    },
  )
  .put(
    '/check-in',
    apiDoc({
      tag: 'Scheduling',
      summary: 'Check in on a weekly objective',
      response: WeeklyFocusOut,
    }),
    zJson(CheckInWeeklyObjectiveInput),
    async (c) => {
      const userId = c.get('session')?.user.id;
      if (!userId) throw new AuthError();
      const input = c.req.valid('json');
      requireMonday(input.weekStartDate);
      const hubId = (await scope(userId)).hubId;
      const [row] = await db
        .select()
        .from(weeklyFocusWeek)
        .where(
          and(
            eq(weeklyFocusWeek.hubId, hubId),
            eq(weeklyFocusWeek.weekStartDate, input.weekStartDate),
          ),
        )
        .limit(1);
      if (!row) throw new ConflictError('The weekly focus changed before this check-in');
      const latest = row.accepted.at(-1);
      if (row.revision !== input.expectedRevision || !latest)
        throw new ConflictError('The weekly focus changed before this check-in');
      if (!latest.focus.objectives.some((item) => item.id === input.objectiveId))
        throw new NotFoundError('Objective not found');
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
      if (!saved) throw new ConflictError('The weekly focus changed before this check-in');
      return ok(c, WeeklyFocusOut, await read(userId, input.weekStartDate));
    },
  );

export default weeklyFocus;
