import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as DbModule from '@docket/db';

import { getDb, one, seedBaseOrg } from '../../support/routes-harness';
import {
  workspacePolicy,
  workspaceSnapshot,
} from '../../../../../domains/connections/tests/notion-workspace-fixtures';
import { discoverWorkspace } from '../../../src/services/notion-workspace/discovery';
import { reviewNotionAdoption } from '../../../src/services/notion-workspace/review';

vi.mock('../../../src/services/notion-workspace/discovery', () => ({ discoverWorkspace: vi.fn() }));

let schema: typeof DbModule;
let database: typeof DbModule.db;
beforeAll(async () => {
  schema = await getDb();
  database = schema.db;
});

/** Isolated review context with real local storage and synthetic provider facts. */
async function reviewFixture() {
  const base = await seedBaseOrg(database, schema);
  const connection = one(
    await database
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        createdBy: base.humanActorId,
        provider: 'notion',
        pattern: 'connector',
        status: 'connected',
      })
      .returning(),
  );
  const input = {
    organizationId: base.orgId,
    integrationId: connection.id,
    actorId: base.humanActorId,
  };
  vi.mocked(discoverWorkspace).mockResolvedValue(
    workspaceSnapshot({ organizationId: base.orgId, integrationId: connection.id }),
  );
  const read = async () =>
    one(
      await database
        .select()
        .from(schema.notionWorkspace)
        .where(
          and(
            eq(schema.notionWorkspace.organizationId, base.orgId),
            eq(schema.notionWorkspace.integrationId, connection.id),
          ),
        ),
    );
  return { input, read };
}

describe('local adoption-review persistence', () => {
  it('stores only a review draft, returns the stored revision and tolerates an exact retry', async () => {
    const { input, read } = await reviewFixture();
    const policy = workspacePolicy();
    const first = await reviewNotionAdoption(input, policy);
    expect(first.activation).toBe('disabled');
    expect(await read()).toMatchObject({
      state: 'review',
      revision: first.revision,
      fingerprint: first.fingerprint,
    });
    expect(await reviewNotionAdoption(input, policy)).toEqual(first);
    expect((await read()).revision).toBe(1);
  });

  it('rejects stale changed choices and accepts exactly the next review revision', async () => {
    const { input, read } = await reviewFixture();
    await reviewNotionAdoption(input, workspacePolicy());
    await expect(
      reviewNotionAdoption(input, workspacePolicy({ homePageId: 'another_home' })),
    ).rejects.toMatchObject({ status: 409 });
    const next = await reviewNotionAdoption(
      input,
      workspacePolicy({ revision: 2, homePageId: 'another_home' }),
    );
    expect(next.revision).toBe(2);
    expect((await read()).revision).toBe(2);
  });

  it('never changes active source ownership through a review request', async () => {
    const { input, read } = await reviewFixture();
    await reviewNotionAdoption(input, workspacePolicy());
    const row = await read();
    await database
      .update(schema.notionWorkspace)
      .set({ state: 'active' })
      .where(eq(schema.notionWorkspace.id, row.id));
    await expect(
      reviewNotionAdoption(input, workspacePolicy({ revision: 2 })),
    ).rejects.toMatchObject({ status: 409 });
    expect((await read()).state).toBe('active');
  });
});
