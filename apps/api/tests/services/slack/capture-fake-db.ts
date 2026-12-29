/**
 * Lightweight in-memory Drizzle-shaped DB double for Slack Quick Capture unit tests.
 */
import type { Database } from '@docket/db';

type FakeRow = Record<string, unknown>;

export interface FakeStore {
  tasks: FakeRow[];
  attachments: FakeRow[];
  externalActors: FakeRow[];
  sourcePersonRefs: FakeRow[];
  hubs: FakeRow[];
  dailyPlanItems: FakeRow[];
  teams: FakeRow[];
  projects: FakeRow[];
  programs: FakeRow[];
  actors: FakeRow[];
  channelBindings: FakeRow[];
}

function tableName(table: unknown): string {
  const sym = Object.getOwnPropertySymbols(table as object).find((s) =>
    s.toString().includes('Name'),
  );
  return sym ? String((table as Record<symbol, unknown>)[sym]) : '';
}

function rowsForTable(store: FakeStore, name: string): FakeRow[] {
  switch (name) {
    case 'task':
      return store.tasks;
    case 'attachment':
      return store.attachments;
    case 'external_actor':
      return store.externalActors;
    case 'source_person_reference':
      return store.sourcePersonRefs;
    case 'hub':
      return store.hubs;
    case 'daily_plan_item':
      return store.dailyPlanItems;
    case 'team':
      return store.teams;
    case 'project':
      return store.projects;
    case 'program':
      return store.programs;
    case 'actor':
      return store.actors;
    case 'slack_channel_binding':
      return store.channelBindings;
    default:
      return [];
  }
}

export function makeStore(): FakeStore {
  return {
    tasks: [],
    attachments: [],
    externalActors: [],
    sourcePersonRefs: [],
    hubs: [{ id: 'hub_1', userId: 'user_1' }],
    dailyPlanItems: [],
    teams: [{ id: 'team_events', organizationId: 'org_1', name: 'Events' }],
    projects: [{ id: 'proj_q1', organizationId: 'org_1', archivedAt: null }],
    programs: [],
    actors: [{ id: 'act_priya', organizationId: 'org_1' }],
    channelBindings: [
      {
        organizationId: 'org_1',
        teamId: 'T123',
        channelId: 'C456',
        channelName: 'q1-launch',
        targetKind: 'project',
        targetId: 'proj_q1',
        broadcastMode: 'contextual',
      },
    ],
  };
}

export function createFakeDb(store: FakeStore): Database {
  let seq = 0;
  const fake = {
    select: () => ({
      from: (tbl: unknown) => {
        const rows = [...rowsForTable(store, tableName(tbl))];
        const chain = {
          where: () => chain,
          orderBy: () => chain,
          limit: (n: number) => Promise.resolve(rows.slice(0, n)),
          then: <T>(resolve: (val: FakeRow[]) => T): T => resolve(rows),
        };
        return chain;
      },
    }),
    insert: (tbl: unknown) => ({
      values: (vals: FakeRow) => {
        const name = tableName(tbl);
        const target = rowsForTable(store, name);
        const row: FakeRow = {
          id: `${name}_${String(++seq)}`,
          archivedAt: null,
          createdAt: new Date('2026-12-29T00:00:00.000Z'),
          updatedAt: new Date('2026-12-29T00:00:00.000Z'),
          actorId: null,
          ...vals,
        };
        const commit = (): FakeRow => {
          if (name === 'source_person_reference') {
            const existing = target.find(
              (item) =>
                item['subjectType'] === row['subjectType'] &&
                item['subjectId'] === row['subjectId'] &&
                item['field'] === row['field'] &&
                item['externalActorId'] === row['externalActorId'],
            );
            if (existing) {
              Object.assign(existing, {
                sourceDisplayName: row['sourceDisplayName'],
                detachedAt: null,
              });
              return existing;
            }
          }
          target.push(row);
          return row;
        };
        return {
          returning: () => Promise.resolve([commit()]),
          onConflictDoUpdate: () => ({ returning: () => Promise.resolve([commit()]) }),
          then: <T>(resolve: (val: undefined) => T): T => {
            commit();
            return resolve(undefined);
          },
        };
      },
    }),
    update: (tbl: unknown) => ({
      set: (patch: FakeRow) => ({
        where: () => {
          for (const row of rowsForTable(store, tableName(tbl))) Object.assign(row, patch);
          return Promise.resolve([]);
        },
      }),
    }),
  };
  return fake as unknown as Database;
}
