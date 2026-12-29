/**
 * `@docket/api` — Slack channel-to-work-object binding CRUD, uniqueness, org isolation,
 * broadcast mode persistence, Paid Canvas entitlement gating, and route guard tests.
 */
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type { AppEnv } from '../../../src/context';
import { NotFoundError, onError, ProductRequiredError } from '../../../src/error';
import type * as BindingsRouteModule from '../../../src/routes/slack-channel-bindings';
import type * as BindingsModule from '../../../src/services/slack/channel-bindings';
import { getDb, one, seedTaskAccessOrg } from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let bindings!: typeof BindingsModule;
let bindingsRoutes!: typeof BindingsRouteModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  bindings = await import('../../../src/services/slack/channel-bindings');
  bindingsRoutes = await import('../../../src/routes/slack-channel-bindings');
});

interface SeededOrgFixture {
  readonly orgId: string;
  readonly teamId: string;
  readonly humanActorId: string;
  readonly integrationId: string;
  readonly slackTeamId: string;
  readonly projectId: string;
  readonly programId: string;
  readonly initiativeId: string;
  readonly projectStatusId: string;
  readonly projectStatusKey: string;
}

interface SeedBoundOrgOptions {
  readonly freePlan?: boolean;
}

async function seedBoundOrg(options?: SeedBoundOrgOptions): Promise<SeededOrgFixture> {
  const base = await seedTaskAccessOrg(db, schema);
  if (options?.freePlan) {
    await db
      .delete(schema.organizationProductEntitlement)
      .where(eq(schema.organizationProductEntitlement.organizationId, base.orgId));
  }
  const slackTeamId = `T-${base.orgId.slice(-6)}`;
  const intg = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        externalAccountId: 'U-BOT',
        createdBy: base.humanActorId,
        connection: {
          externalWorkspaceId: slackTeamId,
          account: 'Workspace Slack',
          appActorId: 'U-BOT',
        },
      })
      .returning({ id: schema.integration.id }),
  );
  const statuses = await db
    .select({
      id: schema.workStatus.id,
      entityType: schema.workStatus.entityType,
      key: schema.workStatus.key,
    })
    .from(schema.workStatus)
    .where(eq(schema.workStatus.organizationId, base.orgId));
  const statusFor = (entityType: string): { id: string; key: string } => {
    const match = statuses.find((s) => s.entityType === entityType);
    if (!match) throw new Error(`Missing workStatus for ${entityType}`);
    return { id: match.id, key: match.key };
  };
  const projStatus = statusFor('project');
  const progStatus = statusFor('program');
  const initStatus = statusFor('initiative');

  const proj = one(
    await db
      .insert(schema.project)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        name: 'Q1 Launch',
        statusId: projStatus.id,
        status: projStatus.key,
        visibility: 'public',
      })
      .returning({ id: schema.project.id }),
  );
  const prog = one(
    await db
      .insert(schema.program)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        name: 'Core Platform',
        statusId: progStatus.id,
        status: progStatus.key,
        visibility: 'public',
      })
      .returning({ id: schema.program.id }),
  );
  const init = one(
    await db
      .insert(schema.initiative)
      .values({
        organizationId: base.orgId,
        leadTeamId: base.teamId,
        name: 'Market Expansion',
        statusId: initStatus.id,
        status: initStatus.key,
      })
      .returning({ id: schema.initiative.id }),
  );

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    humanActorId: base.humanActorId,
    integrationId: intg.id,
    slackTeamId,
    projectId: proj.id,
    programId: prog.id,
    initiativeId: init.id,
    projectStatusId: projStatus.id,
    projectStatusKey: projStatus.key,
  };
}

function buildTestApp(orgId: string, actorId: string, role: 'owner' | 'member'): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.onError(onError);
  app.use('*', async (c, next) => {
    c.set('actorCtx', {
      orgId,
      actorId,
      role,
      kind: 'human',
      userId: `user-${actorId}`,
      performerKind: 'human',
      performerId: actorId,
      isOrgPersonal: false,
      capabilities: role === 'owner' ? ['read', 'contribute', 'manage'] : ['read'],
    } as unknown as AppEnv['Variables']['actorCtx']);
    await next();
  });
  app.route('/', bindingsRoutes.slackChannelBindingRoutes);
  return app;
}

describe('slack channel bindings service', () => {
  it('supports CRUD across all four target kinds and normalizes channel names', async () => {
    const org = await seedBoundOrg();

    const createdProject = await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        integrationId: org.integrationId,
        teamId: org.slackTeamId,
        channelId: 'C_PROJ',
        channelName: '#q1-launch',
        targetKind: 'project',
        targetId: org.projectId,
        broadcastMode: 'always_broadcast',
        canvasEnabled: true,
        createdBy: org.humanActorId,
      },
      db,
    );
    expect(createdProject.channelName).toBe('q1-launch');
    expect(createdProject.targetKind).toBe('project');
    expect(createdProject.targetName).toBe('Q1 Launch');
    expect(createdProject.broadcastMode).toBe('always_broadcast');
    expect(createdProject.canvasEnabled).toBe(true);

    await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        channelId: 'C_INIT',
        channelName: 'expansion',
        targetKind: 'initiative',
        targetId: org.initiativeId,
        broadcastMode: 'always_thread',
      },
      db,
    );
    await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        channelId: 'C_PROG',
        channelName: 'platform',
        targetKind: 'program',
        targetId: org.programId,
      },
      db,
    );
    await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        channelId: 'C_TEAM',
        channelName: 'team-room',
        targetKind: 'team',
        targetId: org.teamId,
      },
      db,
    );

    const listed = await bindings.listChannelBindings(org.orgId, { database: db });
    expect(listed.map((row) => row.channelId)).toEqual(['C_INIT', 'C_PROG', 'C_PROJ', 'C_TEAM']);
    expect(listed.find((row) => row.channelId === 'C_PROG')?.broadcastMode).toBe('contextual');

    const fetched = await bindings.getChannelBindingForChannel(
      org.orgId,
      org.slackTeamId,
      'C_INIT',
      db,
    );
    expect(fetched?.broadcastMode).toBe('always_thread');
    expect(fetched?.targetId).toBe(org.initiativeId);

    const deleted = await bindings.deleteChannelBinding(org.orgId, org.slackTeamId, 'C_INIT', db);
    expect(deleted).toBe(true);
    expect(
      await bindings.getChannelBindingForChannel(org.orgId, org.slackTeamId, 'C_INIT', db),
    ).toBeNull();
    expect(await bindings.deleteChannelBinding(org.orgId, org.slackTeamId, 'C_INIT', db)).toBe(
      false,
    );
  });

  it('enforces one Docket work object per (organizationId, teamId, channelId)', async () => {
    const org = await seedBoundOrg();

    const first = await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        teamId: org.slackTeamId,
        channelId: 'C_SINGLE',
        channelName: 'launch',
        targetKind: 'project',
        targetId: org.projectId,
        broadcastMode: 'contextual',
      },
      db,
    );
    const second = await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        teamId: org.slackTeamId,
        channelId: 'C_SINGLE',
        channelName: 'launch-renamed',
        targetKind: 'program',
        targetId: org.programId,
        broadcastMode: 'always_thread',
      },
      db,
    );

    expect(second.id).toBe(first.id);
    expect(second.channelName).toBe('launch-renamed');
    expect(second.targetKind).toBe('program');
    expect(second.targetId).toBe(org.programId);
    expect(second.broadcastMode).toBe('always_thread');

    const rows = await db
      .select()
      .from(schema.slackChannelBinding)
      .where(
        and(
          eq(schema.slackChannelBinding.organizationId, org.orgId),
          eq(schema.slackChannelBinding.channelId, 'C_SINGLE'),
        ),
      );
    expect(rows).toHaveLength(1);
  });

  it('rejects cross-org target objects, archived targets, and cross-org integrations', async () => {
    const orgA = await seedBoundOrg();
    const orgB = await seedBoundOrg();

    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: orgA.orgId,
          teamId: orgA.slackTeamId,
          channelId: 'C_XORG_TARGET',
          channelName: 'nope',
          targetKind: 'project',
          targetId: orgB.projectId,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: orgA.orgId,
          integrationId: orgB.integrationId,
          teamId: orgA.slackTeamId,
          channelId: 'C_XORG_INTG',
          channelName: 'nope',
          targetKind: 'project',
          targetId: orgA.projectId,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const archivedProject = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: orgA.orgId,
          teamId: orgA.teamId,
          name: 'Archived Effort',
          statusId: orgA.projectStatusId,
          status: orgA.projectStatusKey,
          visibility: 'public',
          archivedAt: new Date(),
        })
        .returning({ id: schema.project.id }),
    );
    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: orgA.orgId,
          teamId: orgA.slackTeamId,
          channelId: 'C_ARCHIVED',
          channelName: 'archived',
          targetKind: 'project',
          targetId: archivedProject.id,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('gates canvasEnabled behind Paid entitlement while keeping capture-default bindings Free', async () => {
    const freeOrg = await seedBoundOrg({ freePlan: true });

    const freeBinding = await bindings.upsertChannelBinding(
      {
        organizationId: freeOrg.orgId,
        teamId: freeOrg.slackTeamId,
        channelId: 'C_FREE',
        channelName: 'free-capture',
        targetKind: 'project',
        targetId: freeOrg.projectId,
        broadcastMode: 'always_broadcast',
        canvasEnabled: false,
      },
      db,
    );
    expect(freeBinding.canvasEnabled).toBe(false);
    expect(freeBinding.broadcastMode).toBe('always_broadcast');

    const meta = await bindings.listChannelBindingsWithMeta(freeOrg.orgId, db);
    expect(meta.hasPaidCanvasPlan).toBe(false);
    expect(meta.bindings).toHaveLength(1);
    expect(meta.bindings[0]?.targetName).toBe('Q1 Launch');

    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: freeOrg.orgId,
          teamId: freeOrg.slackTeamId,
          channelId: 'C_FREE',
          channelName: 'free-capture',
          targetKind: 'project',
          targetId: freeOrg.projectId,
          canvasEnabled: true,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(ProductRequiredError);
  });

  it('enforces capabilityGuard("manage") on mutating HTTP routes', async () => {
    const org = await seedBoundOrg();
    const memberApp = buildTestApp(org.orgId, org.humanActorId, 'member');
    const ownerApp = buildTestApp(org.orgId, org.humanActorId, 'owner');

    const readRes = await memberApp.request('/bindings');
    expect(readRes.status).toBe(200);

    const putDenied = await memberApp.request('/bindings/C_HTTP', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        channelId: 'C_HTTP',
        channelName: 'http-room',
        targetKind: 'project',
        targetId: org.projectId,
        broadcastMode: 'always_thread',
        canvasEnabled: false,
      }),
    });
    expect(putDenied.status).toBe(403);

    const putOk = await ownerApp.request('/bindings/C_HTTP', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        channelId: 'C_HTTP',
        channelName: 'http-room',
        targetKind: 'project',
        targetId: org.projectId,
        broadcastMode: 'always_thread',
        canvasEnabled: false,
      }),
    });
    expect(putOk.status).toBe(200);

    const deleteDenied = await memberApp.request('/bindings/C_HTTP', { method: 'DELETE' });
    expect(deleteDenied.status).toBe(403);

    const syncDenied = await memberApp.request('/bindings/C_HTTP/sync-canvas', { method: 'POST' });
    expect(syncDenied.status).toBe(403);

    const deleteOk = await ownerApp.request('/bindings/C_HTTP', { method: 'DELETE' });
    expect(deleteOk.status).toBe(200);
  });
});
