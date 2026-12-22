/** A person with a connected calendar whose events a test chooses, synced for real. */
import { and, asc, eq } from 'drizzle-orm';
import { expect } from 'vitest';

import type * as DbModule from '@docket/db';
import {
  syncCalendarConnections,
  type CalendarProviderAdapter,
  type CalendarProviderSyncModule,
  type ProviderItemSnapshot,
  type ProviderLayerSnapshot,
} from '../../src/routes/calendar-sync-engine';
import type { EventTaskTally } from '../../src/services/event-tasks/reconcile';
import { getDb, one, seedBaseOrg, seedGoogleAccount, seedUserWithHub } from './routes-harness';

/** When every sync in these tests happens. */
export const NOW = new Date('2035-01-08T17:00:00.000Z');

const LAYER: ProviderLayerSnapshot = {
  externalLayerId: 'primary',
  sourceIdentity: { namespace: 'fake-calendar', value: 'primary' },
  sourceRelationship: 'owned',
  sourceManagement: { canRemoveSubscription: false, requiresIncrementalConsent: false },
  suggestedGroupKey: null,
  title: 'Personal',
  description: null,
  timezone: 'America/Los_Angeles',
  color: null,
  accessRole: 'owner',
  primary: true,
  editableCore: true,
};

/** A fundraiser on the evening of January 18, ten days after {@link NOW}. */
export function providerEvent(overrides: Partial<ProviderItemSnapshot> = {}): ProviderItemSnapshot {
  return {
    externalEventId: 'gala',
    eventIdentity: { namespace: 'fake-event:primary', value: 'gala' },
    occurrenceIdentity: null,
    recurringEventId: null,
    status: 'confirmed',
    title: 'Spring Fundraiser',
    description: null,
    location: null,
    htmlLink: null,
    // 6 PM on January 18 in Los Angeles, which is already January 19 in UTC.
    startsAt: new Date('2035-01-19T02:00:00.000Z'),
    endsAt: new Date('2035-01-19T05:00:00.000Z'),
    allDayStartDate: null,
    allDayEndDate: null,
    timezone: 'America/Los_Angeles',
    organizer: null,
    attendees: [],
    updatedExternalAt: null,
    externalEtag: null,
    permissions: { canEditCore: true, canDelete: true, readOnlyReason: null },
    cancelled: false,
    raw: {},
    ...overrides,
  };
}

/** A person, their workspace, and a way to sync their calendar. */
export interface CalendarOwner {
  readonly schema: typeof DbModule;
  readonly userId: string;
  readonly orgId: string;
  readonly actorId: string;
  /** Sync a calendar holding exactly these events, then update the tasks. */
  readonly sync: (events: ProviderItemSnapshot[]) => Promise<EventTaskTally>;
}

/** A calendar provider whose next pull returns whatever `events` holds. */
function fakeProvider(
  account: string,
  events: () => ProviderItemSnapshot[],
): CalendarProviderSyncModule {
  const adapter: CalendarProviderAdapter = {
    provider: 'google',
    listLayers: async () => [LAYER],
    pullChanges: async () => ({
      items: events(),
      nextCursor: null,
      cursorInvalid: false,
      full: true,
    }),
    pushItem: () => Promise.reject(new Error('this calendar is only read')),
    deleteItem: () => Promise.reject(new Error('this calendar is only read')),
    stopWatch: async () => undefined,
  };
  return {
    adapter,
    discoverConnections: async () => [
      {
        externalAccountId: account,
        accountEmail: 'ada@example.org',
        accountName: null,
        accountPictureUrl: null,
        raw: null,
      },
    ],
    resolveCredentials: async () => ({ accessToken: 'fake-token' }),
    captureScopeState: () => ({
      grantedScopes: ['fake.scope'],
      calendarRead: true,
      calendarWrite: true,
      capturedAt: NOW.toISOString(),
    }),
  };
}

/** Seed a person with one calendar and one workspace, personal unless said otherwise. */
export async function seedOwner(name: string, isPersonal = true): Promise<CalendarOwner> {
  const schema = await getDb();
  const { reconcileEventTasks } = await import('../../src/services/event-tasks/reconcile');
  const userId = await seedUserWithHub(schema.db, schema, name);
  await seedGoogleAccount(schema.db, schema, userId, `${name}-account`);
  const { orgId } = await seedBaseOrg(schema.db, schema);
  await schema.db
    .update(schema.organization)
    .set({ isPersonal })
    .where(eq(schema.organization.id, orgId));
  const member = one(
    await schema.db
      .insert(schema.actor)
      .values({ organizationId: orgId, kind: 'human', displayName: name, userId })
      .returning({ id: schema.actor.id }),
  );
  await schema.db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'actor',
    subjectId: member.id,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: ['view', 'comment', 'contribute', 'assign', 'manage'],
    cascades: true,
  });
  let current: ProviderItemSnapshot[] = [];
  const adapters = { google: fakeProvider(`${name}-account`, () => current) };
  return {
    schema,
    userId,
    orgId,
    actorId: member.id,
    sync: async (events) => {
      current = events;
      const result = await syncCalendarConnections(schema.db, { userId, adapters, now: NOW });
      expect(result.errors).toEqual([]);
      return reconcileEventTasks(userId, NOW);
    },
  };
}

/** The live tasks in a workspace as `title: due date`, earliest first. */
export async function dueTasks(owner: CalendarOwner): Promise<string[]> {
  const { schema } = owner;
  const rows = await schema.db
    .select()
    .from(schema.task)
    .where(eq(schema.task.organizationId, owner.orgId))
    .orderBy(asc(schema.task.dueDate));
  return rows
    .filter((row) => row.archivedAt === null)
    .map((row) => `${row.title}: ${row.dueDate?.toISOString().slice(0, 10) ?? 'none'}`);
}

/** The task with exactly this title. */
export async function taskNamed(owner: CalendarOwner, title: string) {
  const { schema } = owner;
  return one(
    await schema.db
      .select()
      .from(schema.task)
      .where(and(eq(schema.task.organizationId, owner.orgId), eq(schema.task.title, title))),
  );
}
