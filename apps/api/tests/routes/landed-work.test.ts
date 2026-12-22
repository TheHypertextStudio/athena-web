/** A pull request that lands completes the Docket tasks it names. */
import { assertDefined } from '@docket/test-utils';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import type { Capability } from '@docket/identity-access/capabilities';
import { seedMcpUpdateOrg, type McpUpdateSeed } from '../mcp/mcp-update-tool-fixtures';
import { getMigratedDb } from '../support/db';

let schema!: typeof DbModule;

beforeAll(async () => {
  schema = await getMigratedDb();
});

interface Workspace {
  readonly seed: McpUpdateSeed;
  readonly integrationId: string;
}

/** A workspace whose caller connected GitHub. */
async function workspace(capabilities: readonly Capability[] = ['contribute']): Promise<Workspace> {
  const seed = await seedMcpUpdateOrg(schema.db, schema, capabilities);
  const [row] = await schema.db
    .insert(schema.integration)
    .values({
      organizationId: seed.orgId,
      provider: 'github',
      pattern: 'connector',
      roles: ['work'],
      connection: { externalWorkspaceId: `install-${seed.orgId}` },
      status: 'connected',
      createdBy: seed.actorId,
    })
    .returning({ id: schema.integration.id });
  return { seed, integrationId: assertDefined(row).id };
}

async function seedTask(seed: McpUpdateSeed): Promise<string> {
  const [row] = await schema.db
    .insert(schema.task)
    .values({
      organizationId: seed.orgId,
      teamId: seed.teamId,
      title: 'Fix sign-in',
      state: 'todo',
      statusId: seed.statusId('task', 'todo'),
      visibility: 'public',
    })
    .returning({ id: schema.task.id });
  return assertDefined(row).id;
}

let delivery = 0;

/** Deliver a closed pull request that names `taskId`, and drain the inbox. */
async function closePull(target: Workspace, taskId: string, merged = true): Promise<void> {
  const { sweepInboundEvents } = await import('../../src/routes/event-sync');
  delivery += 1;
  await schema.db.insert(schema.inboundEvent).values({
    organizationId: target.seed.orgId,
    integrationId: target.integrationId,
    provider: 'github',
    externalEventId: `landed-${String(delivery)}`,
    eventType: 'pull_request',
    payload: {
      action: 'closed',
      repository: { default_branch: 'main' },
      pull_request: {
        id: delivery,
        merged,
        base: { ref: 'main' },
        title: 'Repair the session cookie',
        body: `Docket-Task: ${taskId}`,
        html_url: 'https://github.com/acme/app/pull/1',
      },
    },
    signatureVerified: true,
  });
  expect((await sweepInboundEvents(new Date())).failed).toBe(0);
}

async function outcome(taskId: string) {
  const [row] = await schema.db.select().from(schema.task).where(eq(schema.task.id, taskId));
  const links = await schema.db
    .select({ title: schema.attachment.title, url: schema.attachment.url })
    .from(schema.attachment)
    .where(and(eq(schema.attachment.subjectType, 'task'), eq(schema.attachment.subjectId, taskId)));
  return { done: assertDefined(row).completedAt !== null, links };
}

const UNTOUCHED = { done: false, links: [] };

describe('a pull request that names a task', () => {
  it('completes the task and links the change when it merges, once', async () => {
    const target = await workspace();
    const taskId = await seedTask(target.seed);
    await closePull(target, taskId);
    await closePull(target, taskId);
    expect(await outcome(taskId)).toEqual({
      done: true,
      links: [{ title: 'Repair the session cookie', url: 'https://github.com/acme/app/pull/1' }],
    });
  });

  it('changes nothing when it closes without merging', async () => {
    const target = await workspace();
    const taskId = await seedTask(target.seed);
    await closePull(target, taskId, false);
    expect(await outcome(taskId)).toEqual(UNTOUCHED);
  });

  it('never reaches a task in another workspace', async () => {
    const other = await workspace();
    const taskId = await seedTask(other.seed);
    await closePull(await workspace(), taskId);
    expect(await outcome(taskId)).toEqual(UNTOUCHED);
  });

  it('changes nothing when the person who connected GitHub cannot edit the task', async () => {
    const target = await workspace(['view']);
    const taskId = await seedTask(target.seed);
    await closePull(target, taskId);
    expect(await outcome(taskId)).toEqual(UNTOUCHED);
  });
});
