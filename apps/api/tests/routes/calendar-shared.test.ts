/**
 * `@docket/api` — `buildAgendaPayload` / `readCalendarSettings` (calendar-shared.ts), driven
 * directly (no HTTP router) against the seeded database.
 *
 * @remarks
 * `tests/routes/calendar-agenda.test.ts` and `calendar-shared-serializers.test.ts` already cover
 * this module's serializers and its happy-path route wiring. This file closes the branches those
 * leave untouched: a Hub-less caller, a daily-plan item with no timebox yet, the
 * `includeGoogleCalendar: false` short-circuit, the `connectionIds` post-filter (both an empty
 * and a matching result), and `readCalendarSettings`'s per-connection calendar counts.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as CalendarSharedModule from '../../src/routes/calendar-shared';
import {
  getDb,
  one,
  seedBaseOrg,
  seedGoogleAccount,
  seedUserWithHub,
} from '../support/routes-harness';

let calendarShared: typeof CalendarSharedModule;

beforeAll(async () => {
  calendarShared = await import('../../src/routes/calendar-shared');
});

interface LegacyTimeboxFixtureOptions {
  readonly actorStatus?: 'active' | 'suspended';
  readonly archived?: boolean;
  readonly guest?: boolean;
  readonly taskVisibility?: 'public' | 'private';
  readonly grantTaskView?: boolean;
}

/** Seed a pre-existing pointer, as can exist from before daily-plan write authorization. */
async function seedLegacyTimeboxFixture(options: LegacyTimeboxFixtureOptions = {}) {
  const schema = await getDb();
  const userId = await seedUserWithHub(schema.db, schema, 'LegacyTimebox');
  const base = await seedBaseOrg(schema.db, schema);
  const role = one(
    await schema.db
      .insert(schema.role)
      .values({
        organizationId: base.orgId,
        key: options.guest ? 'guest' : 'member',
        name: options.guest ? 'Guest' : 'Member',
      })
      .returning({ id: schema.role.id }),
  );
  await schema.db
    .update(schema.actor)
    .set({
      userId,
      roleId: role.id,
      status: options.actorStatus ?? 'active',
      archivedAt: options.archived ? new Date('2026-08-14T00:00:00.000Z') : null,
    })
    .where(eq(schema.actor.id, base.humanActorId));
  const task = one(
    await schema.db
      .insert(schema.task)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        title: 'Legacy private timebox',
        state: 'todo',
        statusId: base.statusId('task', 'todo'),
        priority: 'high',
        visibility: options.taskVisibility ?? 'public',
      })
      .returning({ id: schema.task.id }),
  );
  if (options.grantTaskView) {
    await schema.db.insert(schema.grant).values({
      organizationId: base.orgId,
      subjectKind: 'actor',
      subjectId: base.humanActorId,
      resourceKind: 'task',
      resourceId: task.id,
      capabilities: ['view'],
      effect: 'allow',
      cascades: false,
    });
  }
  const hubId = one(
    await schema.db
      .select({ id: schema.hub.id })
      .from(schema.hub)
      .where(eq(schema.hub.userId, userId)),
  ).id;
  await schema.db.insert(schema.dailyPlanItem).values({
    hubId,
    refOrganizationId: base.orgId,
    refTaskId: task.id,
    date: '2026-08-14',
    timeboxStartsAt: new Date('2026-08-14T15:00:00.000Z'),
    timeboxEndsAt: new Date('2026-08-14T16:00:00.000Z'),
  });

  return { userId, taskId: task.id };
}

describe('buildAgendaPayload', () => {
  it('returns no entries for a caller with no Hub row', async () => {
    const schema = await getDb();
    const userId = one(
      await schema.db
        .insert(schema.user)
        .values({ name: 'NoHub', email: `no-hub-${Math.random().toString(36).slice(2)}@x.test` })
        .returning({ id: schema.user.id }),
    ).id;

    const payload = await calendarShared.buildAgendaPayload(userId, { date: '2026-07-01' });
    expect(payload).toEqual({ date: '2026-07-01', entries: [] });
  });

  it('omits a daily-plan item that has no timebox scheduled yet', async () => {
    const schema = await getDb();
    const userId = await seedUserWithHub(schema.db, schema, 'NoTimebox');
    const base = await seedBaseOrg(schema.db, schema);
    const hubId = one(
      await schema.db
        .select({ id: schema.hub.id })
        .from(schema.hub)
        .where(eq(schema.hub.userId, userId)),
    ).id;
    const task = one(
      await schema.db
        .insert(schema.task)
        .values({
          organizationId: base.orgId,
          teamId: base.teamId,
          title: 'Untimeboxed task',
          state: 'todo',
          statusId: base.statusId('task', 'todo'),
          priority: 'none',
        })
        .returning({ id: schema.task.id }),
    );
    await schema.db.insert(schema.dailyPlanItem).values({
      hubId,
      refOrganizationId: base.orgId,
      refTaskId: task.id,
      date: '2026-07-01',
    });

    const payload = await calendarShared.buildAgendaPayload(userId, {
      date: '2026-07-01',
      includeGoogleCalendar: false,
    });
    expect(payload.entries).toEqual([]);
  });

  it('includes a timeboxed daily-plan item as a task_timebox entry', async () => {
    const schema = await getDb();
    const userId = await seedUserWithHub(schema.db, schema, 'Timeboxed');
    const base = await seedBaseOrg(schema.db, schema);
    await schema.db
      .update(schema.actor)
      .set({ userId })
      .where(eq(schema.actor.id, base.humanActorId));
    const hubId = one(
      await schema.db
        .select({ id: schema.hub.id })
        .from(schema.hub)
        .where(eq(schema.hub.userId, userId)),
    ).id;
    const task = one(
      await schema.db
        .insert(schema.task)
        .values({
          organizationId: base.orgId,
          teamId: base.teamId,
          title: 'Timeboxed task',
          state: 'todo',
          statusId: base.statusId('task', 'todo'),
          priority: 'high',
        })
        .returning({ id: schema.task.id }),
    );
    await schema.db.insert(schema.dailyPlanItem).values({
      hubId,
      refOrganizationId: base.orgId,
      refTaskId: task.id,
      date: '2026-07-01',
      timeboxStartsAt: new Date('2026-07-01T15:00:00.000Z'),
      timeboxEndsAt: new Date('2026-07-01T16:00:00.000Z'),
    });

    const payload = await calendarShared.buildAgendaPayload(userId, {
      date: '2026-07-01',
      includeGoogleCalendar: false,
    });
    // A proposal wants only calendar events, and skips the planned work.
    const eventsOnly = await calendarShared.buildAgendaPayload(userId, {
      date: '2026-07-01',
      includeGoogleCalendar: false,
      includeTaskTimeboxes: false,
    });
    expect(eventsOnly.entries).toEqual([]);
    expect(payload.entries).toEqual([
      expect.objectContaining({
        kind: 'task_timebox',
        taskId: task.id,
        title: 'Timeboxed task',
      }),
    ]);
  });

  it.each([
    ['an active Guest without a task grant', { guest: true }],
    ['a suspended human member', { actorStatus: 'suspended' }],
    ['an archived human member', { archived: true }],
    ['an active member without a private-task grant', { taskVisibility: 'private' }],
  ] as const)('does not disclose a legacy task timebox to %s', async (_label, options) => {
    const fixture = await seedLegacyTimeboxFixture(options);

    const payload = await calendarShared.buildAgendaPayload(fixture.userId, {
      date: '2026-08-14',
      includeGoogleCalendar: false,
    });

    expect(payload.entries).toEqual([]);
  });

  it('includes a legacy private timebox after the active member receives a task view grant', async () => {
    const fixture = await seedLegacyTimeboxFixture({
      taskVisibility: 'private',
      grantTaskView: true,
    });

    const payload = await calendarShared.buildAgendaPayload(fixture.userId, {
      date: '2026-08-14',
      includeGoogleCalendar: false,
    });

    expect(payload.entries).toEqual([
      expect.objectContaining({
        kind: 'task_timebox',
        taskId: fixture.taskId,
        title: 'Legacy private timebox',
        state: 'todo',
        priority: 'high',
      }),
    ]);
  });

  async function seedGoogleEvent(
    label: string,
    options: { providerRaw?: Record<string, unknown>; allDay?: boolean } = {},
  ) {
    const schema = await getDb();
    const userId = await seedUserWithHub(schema.db, schema, label);
    await seedGoogleAccount(schema.db, schema, userId, `${label}-sub`);
    const connection = one(
      await schema.db
        .insert(schema.calendarConnection)
        .values({
          userId,
          externalAccountId: `${label}-sub`,
          accountEmail: `${label}@example.com`,
          accountName: label,
          status: 'connected',
        })
        .returning({ id: schema.calendarConnection.id }),
    );
    const layer = one(
      await schema.db
        .insert(schema.calendarLayer)
        .values({
          userId,
          connectionId: connection.id,
          provider: 'google',
          sourceKind: 'provider_calendar',
          title: label,
          timezone: 'UTC',
          selected: true,
        })
        .returning({ id: schema.calendarLayer.id }),
    );
    await schema.db.insert(schema.calendarItem).values({
      userId,
      layerId: layer.id,
      connectionId: connection.id,
      kind: 'provider_event',
      provider: 'google',
      externalCalendarId: 'primary',
      externalEventId: `${label}-evt`,
      status: 'confirmed',
      title: `${label} event`,
      startsAt: options.allDay ? null : new Date('2026-07-01T16:00:00.000Z'),
      endsAt: options.allDay ? null : new Date('2026-07-01T17:00:00.000Z'),
      allDayStartDate: options.allDay ? '2026-07-01' : null,
      allDayEndDate: options.allDay ? '2026-07-02' : null,
      providerRaw: options.providerRaw ?? null,
      syncState: 'clean',
    });
    return { schema, userId, connectionId: connection.id };
  }

  it.each([
    ['TransparentTimed', { transparency: 'transparent' }, false, false],
    ['TransparentAllDay', { transparency: 'transparent' }, true, false],
    ['WorkingLocation', { eventType: 'workingLocation' }, true, false],
    ['OpaqueAllDay', { transparency: 'opaque' }, true, true],
    ['OutOfOffice', { eventType: 'outOfOffice', transparency: 'opaque' }, false, true],
  ] as const)(
    'retains %s in the agenda with its availability fact',
    async (label, providerRaw, allDay, blocksTime) => {
      const { userId } = await seedGoogleEvent(label, { providerRaw, allDay });
      const payload = await calendarShared.buildAgendaPayload(userId, { date: '2026-07-01' });
      expect(payload.entries).toHaveLength(1);
      const entry = payload.entries[0];
      if (entry?.kind !== 'google_calendar_event') throw new Error('Missing calendar agenda entry');
      expect(entry.event).toHaveProperty('blocksTime', blocksTime);
      expect(entry.event.title).toBe(`${label} event`);
      expect(entry.event).not.toHaveProperty('providerRaw');
    },
  );

  it('skips Google Calendar enrichment entirely when includeGoogleCalendar is false', async () => {
    const { userId } = await seedGoogleEvent('SkipGCal');
    const payload = await calendarShared.buildAgendaPayload(userId, {
      date: '2026-07-01',
      includeGoogleCalendar: false,
    });
    expect(payload.entries).toEqual([]);
  });

  it('includes Google Calendar events by default (includeGoogleCalendar omitted)', async () => {
    const { userId } = await seedGoogleEvent('DefaultGCal');
    const payload = await calendarShared.buildAgendaPayload(userId, { date: '2026-07-01' });
    expect(payload.entries).toEqual([expect.objectContaining({ kind: 'google_calendar_event' })]);
  });

  it('returns no entries when connectionIds excludes every matching event', async () => {
    const { userId } = await seedGoogleEvent('FilteredOutGCal');
    const payload = await calendarShared.buildAgendaPayload(userId, {
      date: '2026-07-01',
      connectionIds: ['conn_does_not_exist'],
    });
    expect(payload.entries).toEqual([]);
  });

  it('includes the event when connectionIds names its connection', async () => {
    const { userId, connectionId } = await seedGoogleEvent('FilteredInGCal');
    const payload = await calendarShared.buildAgendaPayload(userId, {
      date: '2026-07-01',
      connectionIds: [connectionId],
    });
    expect(payload.entries).toEqual([expect.objectContaining({ kind: 'google_calendar_event' })]);
  });
});

describe('readCalendarSettings', () => {
  it('aggregates per-connection calendar counts and sorts connections by account email', async () => {
    const schema = await getDb();
    const userId = await seedUserWithHub(schema.db, schema, 'SettingsUser');
    await seedGoogleAccount(schema.db, schema, userId, 'settings-sub-a');
    await seedGoogleAccount(schema.db, schema, userId, 'settings-sub-b');
    const connB = one(
      await schema.db
        .insert(schema.calendarConnection)
        .values({
          userId,
          externalAccountId: 'settings-sub-b',
          accountEmail: 'bea@example.com',
          accountName: 'Bea',
          status: 'connected',
        })
        .returning({ id: schema.calendarConnection.id }),
    );
    const connA = one(
      await schema.db
        .insert(schema.calendarConnection)
        .values({
          userId,
          externalAccountId: 'settings-sub-a',
          accountEmail: 'ada@example.com',
          accountName: 'Ada',
          status: 'connected',
        })
        .returning({ id: schema.calendarConnection.id }),
    );
    await schema.db.insert(schema.calendarList).values([
      {
        userId,
        connectionId: connA.id,
        externalCalendarId: 'primary',
        title: 'Ada Primary',
        selected: true,
      },
      {
        userId,
        connectionId: connA.id,
        externalCalendarId: 'team',
        title: 'Ada Team',
        selected: false,
      },
      {
        userId,
        connectionId: connB.id,
        externalCalendarId: 'primary',
        title: 'Bea Primary',
        selected: true,
      },
    ]);

    const settings = await calendarShared.readCalendarSettings(userId);
    expect(settings.connections.map((c) => c.accountEmail)).toEqual([
      'ada@example.com',
      'bea@example.com',
    ]);
    const adaConn = settings.connections.find((c) => c.id === connA.id);
    expect(adaConn).toMatchObject({ calendarsTotal: 2, calendarsEnabled: 1 });
    const beaConn = settings.connections.find((c) => c.id === connB.id);
    expect(beaConn).toMatchObject({ calendarsTotal: 1, calendarsEnabled: 1 });
  });

  it('reports zero calendars for a connection with none synced yet', async () => {
    const schema = await getDb();
    const userId = await seedUserWithHub(schema.db, schema, 'BareConnection');
    await seedGoogleAccount(schema.db, schema, userId, 'bare-sub');
    await schema.db.insert(schema.calendarConnection).values({
      userId,
      externalAccountId: 'bare-sub',
      accountEmail: 'bare@example.com',
      accountName: 'Bare',
      status: 'connected',
    });

    const settings = await calendarShared.readCalendarSettings(userId);
    expect(settings.connections).toEqual([
      expect.objectContaining({ calendarsTotal: 0, calendarsEnabled: 0 }),
    ]);
  });
});
