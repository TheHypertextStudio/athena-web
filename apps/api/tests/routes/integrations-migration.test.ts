import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { appWithActor, getDb, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let integrations!: unknown;

const J = { 'content-type': 'application/json' };

interface IntegrationRes {
  id: string;
  pattern: string;
  syncMode: string;
  writeBack: boolean;
}

async function body<T>(res: Response): Promise<T> {
  return (await res.json()) as T;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  integrations = (await import('../../src/routes/integrations')).default;
});

interface MigratableProviderRes {
  provider: string;
  migratable: boolean;
}

interface DirectoryRes {
  providers: MigratableProviderRes[];
}

describe('integrations migration defaults', () => {
  it('marks only gtasks and linear as migratable in the directory', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const v = appWithActor(integrations, orgId, ['view']);

    const dir = await body<DirectoryRes>(await v.request('/directory'));
    const migratable = dir.providers
      .filter((p) => p.migratable)
      .map((p) => p.provider)
      .sort();
    expect(migratable).toEqual(['gtasks', 'linear']);
  });

  it('defaults migration POSTs to import syncMode and writeBack false even for write-back providers', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const w = appWithActor(integrations, orgId, ['manage'], humanActorId);

    const created = await body<IntegrationRes>(
      await w.request('/', {
        method: 'POST',
        headers: J,
        body: JSON.stringify({ provider: 'gtasks', pattern: 'migration', roles: ['work'] }),
      }),
    );
    expect(created.pattern).toBe('migration');
    expect(created.syncMode).toBe('import');
    expect(created.writeBack).toBe(false);

    // Converting an existing gtasks live-sync connector updates the row in place to import-only.
    const connector = await body<IntegrationRes>(
      await w.request('/', {
        method: 'POST',
        headers: J,
        body: JSON.stringify({
          provider: 'gtasks',
          pattern: 'connector',
          syncMode: 'mirror',
          externalAccountId: 'acct-gtasks-1',
        }),
      }),
    );
    expect(connector.pattern).toBe('connector');
    expect(connector.syncMode).toBe('mirror');
    expect(connector.writeBack).toBe(true);

    const converted = await body<IntegrationRes>(
      await w.request('/', {
        method: 'POST',
        headers: J,
        body: JSON.stringify({
          provider: 'gtasks',
          pattern: 'migration',
          externalAccountId: 'acct-gtasks-1',
        }),
      }),
    );
    expect(converted.id).toBe(connector.id);
    expect(converted.pattern).toBe('migration');
    expect(converted.syncMode).toBe('import');
    expect(converted.writeBack).toBe(false);
  });
});
