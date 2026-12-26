/** Connecting, reconnecting and disconnecting a provider the deployment withholds. */
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import { env } from '../../src/env';
import { appWithActor, getDb, one, seedBaseOrg } from '../support/routes-harness';

/** `env` is read-only by type, but these cases set one value and restore it afterwards. */
const mutableEnv = env as { CONNECTORS_WITHHELD: string | undefined };

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let integrations!: unknown;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  integrations = (await import('../../src/routes/integrations')).default;
});

describe('withheld connectors', () => {
  afterEach(() => {
    mutableEnv.CONNECTORS_WITHHELD = undefined;
  });

  const connect = (w: ReturnType<typeof appWithActor>, provider: string): Promise<Response> =>
    Promise.resolve(
      w.request('/', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider, pattern: 'connector', roles: ['signal'] }),
      }),
    );

  it('refuses a new connection and still accepts an offered one', async () => {
    mutableEnv.CONNECTORS_WITHHELD = 'gmail,drive';
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const w = appWithActor(integrations, orgId, ['manage'], humanActorId);

    const refused = await connect(w, 'gmail');
    expect(refused.status).toBe(409);
    expect(((await refused.json()) as { code: string }).code).toBe('connector_unavailable');
    expect(
      await db
        .select()
        .from(schema.integration)
        .where(eq(schema.integration.organizationId, orgId)),
    ).toEqual([]);

    expect((await connect(w, 'calendar')).status).toBe(201);
  });

  it('lets an existing connection reconnect and disconnect', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const row = one(
      await db
        .insert(schema.integration)
        .values({
          organizationId: orgId,
          provider: 'gmail',
          pattern: 'connector',
          status: 'error',
          createdBy: humanActorId,
        })
        .returning(),
    );
    mutableEnv.CONNECTORS_WITHHELD = 'gmail,drive';
    const w = appWithActor(integrations, orgId, ['manage'], humanActorId);

    const reconnected = await connect(w, 'gmail');
    expect(reconnected.status).toBe(201);
    expect(((await reconnected.json()) as { id: string }).id).toBe(row.id);
    expect((await w.request(`/${row.id}`, { method: 'DELETE' })).status).toBe(200);
  });
});
