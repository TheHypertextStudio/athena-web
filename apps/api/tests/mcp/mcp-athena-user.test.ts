import { buildLatticeTurnMessages } from '@docket/athena/turn/adapters/lattice';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const getSession = vi.fn(async () => null);
vi.mock('@docket/auth', () => ({ auth: { api: { getSession } } }));

import type * as DbModule from '@docket/db';

import type { internalUserContext as InternalUserContext } from '../../src/mcp/internal-session';
import type { openToolbox as OpenToolbox } from '../../src/agent/toolbox';
import { getMigratedDb } from '../support/db';
import { assertDefined } from '@docket/test-utils';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let internalUserContext!: typeof InternalUserContext;
let openToolbox!: typeof OpenToolbox;

beforeAll(async () => {
  schema = await getMigratedDb();
  db = schema.db;
  ({ internalUserContext } = await import('../../src/mcp/internal-session'));
  ({ openToolbox } = await import('../../src/agent/toolbox'));
});

interface Seed {
  readonly userId: string;
  readonly orgId: string;
  readonly actorId: string;
  readonly roleId: string;
  readonly teamId: string;
}

async function seedUserWorkspace(): Promise<Seed> {
  const slug = `au-${Math.random().toString(36).slice(2, 10)}`;
  const [org] = await db
    .insert(schema.organization)
    .values({ name: slug, slug, lifecycleState: 'active' })
    .returning({ id: schema.organization.id });
  if (!org) throw new Error('seedUserWorkspace failed to create an organization');
  // The tools under test create work in this workspace, and work needs its status set to exist.
  await schema.seedWorkspaceStatuses(db, org.id);
  const [role] = await db
    .insert(schema.role)
    .values({
      organizationId: org.id,
      key: `owner-${slug}`,
      name: 'Owner',
      capabilities: ['view', 'contribute'],
    })
    .returning({ id: schema.role.id });
  const [user] = await db
    .insert(schema.user)
    .values({ name: 'Ada', email: `${slug}@example.com` })
    .returning({ id: schema.user.id });
  const [human] = await db
    .insert(schema.actor)
    .values({
      organizationId: org.id,
      kind: 'human',
      displayName: 'Ada',
      userId: assertDefined(user).id,
      roleId: assertDefined(role).id,
    })
    .returning({ id: schema.actor.id });
  await db.insert(schema.grant).values({
    organizationId: org.id,
    subjectKind: 'role',
    subjectId: assertDefined(role).id,
    resourceKind: 'organization',
    resourceId: org.id,
    capabilities: ['view', 'contribute'],
    effect: 'allow',
  });
  const [team] = await db
    .insert(schema.team)
    .values({ organizationId: org.id, name: 'Core', key: `A${slug.slice(-4)}` })
    .returning({ id: schema.team.id });
  return {
    userId: assertDefined(user).id,
    orgId: org.id,
    actorId: assertDefined(human).id,
    roleId: assertDefined(role).id,
    teamId: assertDefined(team).id,
  };
}

describe('Athena internal user principal', () => {
  it('loads a first-party user context without provisioning an agent identity', async () => {
    const seed = await seedUserWorkspace();

    const ctx = await internalUserContext(seed.userId);

    expect(ctx.principal).toMatchObject({ kind: 'user', userId: seed.userId, userName: 'Ada' });
    expect(ctx.scopes).toEqual([
      'work:read',
      'work:write',
      'time:progress',
      'agents:run',
      'connectors:link',
    ]);
    expect(await db.select().from(schema.agent)).toHaveLength(0);
    const agentActors = await db.select().from(schema.actor).where(eq(schema.actor.kind, 'agent'));
    expect(agentActors).toHaveLength(0);
  });

  it('keeps the whole built-in toolbox inside a local model’s prompt budget', async () => {
    const seed = await seedUserWorkspace();
    const toolbox = await openToolbox({ kind: 'athena', ownerUserId: seed.userId });
    const [system] = buildLatticeTurnMessages({
      system: 'You are Athena.',
      messages: [],
      tools: toolbox.tools,
    });

    // A person's own device pays prompt processing for every token of every tool on every
    // turn. Rendered verbosely, this toolbox pushed a one-line turn to ~40k tokens, past a
    // 32k-context model; compact, its 38 tools measured 57,508 characters (~14k tokens). By 45
    // tools it had reached 67,598, mostly from Zod's 226-character date regex repeated in every
    // date field. With that and the safe-integer bounds dropped it measured 56,187. The bound
    // leaves room for a few more tools and fails first when one arrives with an oversized schema.
    const length = system?.content.length ?? Number.POSITIVE_INFINITY;
    expect(toolbox.tools.length).toBeGreaterThan(10);
    expect(
      length,
      `tool section is ${length} characters for ${toolbox.tools.length} tools`,
    ).toBeLessThan(64_000);
  });

  it('resolves the current human Actor and grants on every Docket call', async () => {
    const seed = await seedUserWorkspace();
    const toolbox = await openToolbox({ kind: 'athena', ownerUserId: seed.userId });
    try {
      const first = await toolbox.callTool('capture', {
        orgId: seed.orgId,
        text: 'First task',
      });
      expect(first.isError).toBe(false);

      await db
        .delete(schema.grant)
        .where(
          and(
            eq(schema.grant.organizationId, seed.orgId),
            eq(schema.grant.subjectKind, 'role'),
            eq(schema.grant.subjectId, seed.roleId),
          ),
        );
      const revoked = await toolbox.callTool('capture', {
        orgId: seed.orgId,
        text: 'Denied task',
      });
      expect(revoked.isError).toBe(true);

      await db.insert(schema.grant).values({
        organizationId: seed.orgId,
        subjectKind: 'role',
        subjectId: seed.roleId,
        resourceKind: 'organization',
        resourceId: seed.orgId,
        capabilities: ['view', 'contribute'],
        effect: 'allow',
      });
      const restored = await toolbox.callTool('capture', {
        orgId: seed.orgId,
        text: 'Restored task',
      });
      expect(restored.isError).toBe(false);

      await db
        .update(schema.actor)
        .set({ status: 'suspended' })
        .where(eq(schema.actor.id, seed.actorId));
      const membershipRevoked = await toolbox.callTool('capture', {
        orgId: seed.orgId,
        text: 'Former member task',
      });
      expect(membershipRevoked.isError).toBe(true);
    } finally {
      await toolbox.close();
    }

    const tasks = await db
      .select({ title: schema.task.title, createdBy: schema.task.createdBy })
      .from(schema.task)
      .where(eq(schema.task.organizationId, seed.orgId));
    expect(tasks).toEqual([
      { title: 'First task', createdBy: seed.actorId },
      { title: 'Restored task', createdBy: seed.actorId },
    ]);
    expect(await db.select().from(schema.agent)).toHaveLength(0);
    expect(await db.select().from(schema.role).where(eq(schema.role.key, 'athena'))).toHaveLength(
      0,
    );
  });
});
