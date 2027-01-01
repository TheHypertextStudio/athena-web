/** `@docket/api` — how long a scheduled sync waits after a provider refuses a connection. */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import type * as IntegrationSyncModule from '../../src/routes/integration-sync';
import { getDb, one, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let sweepConnectorSync!: typeof IntegrationSyncModule.sweepConnectorSync;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  ({ sweepConnectorSync } = await import('../../src/routes/integration-sync'));
});

/** Insert a connector integration for `provider` in `orgId`; returns its id. */
async function seedIntegration(orgId: string, actorId: string, provider: string): Promise<string> {
  const rows = await db
    .insert(schema.integration)
    .values({
      organizationId: orgId,
      provider,
      pattern: 'connector',
      roles: ['work'],
      createdBy: actorId,
    })
    .returning({ id: schema.integration.id });
  return one(rows).id;
}

describe('background sweep of a refused connection', () => {
  it.each([
    { kind: 'auth', failingHours: 1, sinceErrorMinutes: 30, retried: false },
    { kind: 'auth', failingHours: 1, sinceErrorMinutes: 61, retried: true },
    { kind: 'auth', failingHours: 24 * 30, sinceErrorMinutes: 23 * 60, retried: false },
    { kind: 'auth', failingHours: 24 * 30, sinceErrorMinutes: 24 * 60, retried: true },
    { kind: 'network', failingHours: 24 * 30, sinceErrorMinutes: 15, retried: true },
  ])(
    'after $failingHours h of $kind failures and $sinceErrorMinutes min of waiting, tries again: $retried',
    async ({ kind, failingHours, sinceErrorMinutes, retried }) => {
      const { orgId, humanActorId } = await seedBaseOrg(db, schema);
      const id = await seedIntegration(orgId, humanActorId, 'github');
      const now = new Date();
      const lastErrorAt = new Date(now.getTime() - sinceErrorMinutes * 60_000);
      await db
        .update(schema.integration)
        .set({
          status: 'error',
          lastErrorKind: kind,
          lastErrorAt,
          lastSyncedAt: new Date(lastErrorAt.getTime() - failingHours * 3_600_000),
          syncCadenceMinutes: 15,
        })
        .where(eq(schema.integration.id, id));

      await sweepConnectorSync(now);

      const runs = await db
        .select({ id: schema.syncRun.id })
        .from(schema.syncRun)
        .where(eq(schema.syncRun.integrationId, id));
      expect(runs).toHaveLength(retried ? 1 : 0);
    },
  );
});
