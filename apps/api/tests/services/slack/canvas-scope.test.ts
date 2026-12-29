/**
 * `@docket/api` — Branch coverage tests for Slack Canvas target scoping (`canvas-scope.ts`)
 * and snapshot loading (`canvas-snapshot.ts`).
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type * as CanvasScopeModule from '../../../src/services/slack/canvas-scope';
import type * as CanvasSnapshotModule from '../../../src/services/slack/canvas-snapshot';
import type * as BindingsModule from '../../../src/services/slack/channel-bindings';
import {
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
  type StatusIdLookup,
} from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let canvasScope!: typeof CanvasScopeModule;
let canvasSnapshot!: typeof CanvasSnapshotModule;

const FIXED_NOW = new Date('2026-12-29T12:00:00.000Z');
const WEB_ORIGIN = 'https://app.docket.test';

interface EntityStatuses {
  readonly projectId: string;
  readonly projectKey: string;
  readonly programId: string;
  readonly programKey: string;
  readonly initiativeId: string;
  readonly initiativeKey: string;
  readonly taskId: StatusIdLookup;
}

interface OrgSeedResult {
  readonly orgId: string;
  readonly teamId: string;
  readonly humanActorId: string;
  readonly slackTeamId: string;
  readonly integrationId: string;
  readonly statuses: EntityStatuses;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  canvasScope = await import('../../../src/services/slack/canvas-scope');
  canvasSnapshot = await import('../../../src/services/slack/canvas-snapshot');
});

async function seedScopeOrg(): Promise<OrgSeedResult> {
  const base = await seedTaskAccessOrg(db, schema);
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
          account: 'Scope Test Workspace',
          appActorId: 'U-BOT',
        },
      })
      .returning({ id: schema.integration.id }),
  );
  const statusRows = await db
    .select({
      id: schema.workStatus.id,
      entityType: schema.workStatus.entityType,
      key: schema.workStatus.key,
    })
    .from(schema.workStatus)
    .where(eq(schema.workStatus.organizationId, base.orgId));
  const findStatus = (entityType: string): { id: string; key: string } => {
    const match = statusRows.find((entry) => entry.entityType === entityType);
    if (!match) throw new Error(`Missing workStatus for ${entityType}`);
    return { id: match.id, key: match.key };
  };
  const projStatus = findStatus('project');
  const progStatus = findStatus('program');
  const initStatus = findStatus('initiative');
  return {
    orgId: base.orgId,
    teamId: base.teamId,
    humanActorId: base.humanActorId,
    slackTeamId,
    integrationId: intg.id,
    statuses: {
      projectId: projStatus.id,
      projectKey: projStatus.key,
      programId: progStatus.id,
      programKey: progStatus.key,
      initiativeId: initStatus.id,
      initiativeKey: initStatus.key,
      taskId: base.statusId,
    },
  };
}

async function createBindingRow(
  org: OrgSeedResult,
  channelId: string,
  targetKind: 'project' | 'initiative' | 'program' | 'team',
  targetId: string,
): Promise<BindingsModule.SlackChannelBindingRow> {
  return one(
    await db
      .insert(schema.slackChannelBinding)
      .values({
        organizationId: org.orgId,
        integrationId: org.integrationId,
        teamId: org.slackTeamId,
        channelId,
        channelName: channelId.toLowerCase(),
        targetKind,
        targetId,
        broadcastMode: 'contextual',
        canvasEnabled: true,
        canvasId: null,
        createdBy: org.humanActorId,
      })
      .returning(),
  );
}

describe('canvas-scope branches', () => {
  it('returns null for missing or private project, initiative, program, and team targets', async () => {
    const org = await seedScopeOrg();
    for (const kind of ['project', 'initiative', 'program', 'team'] as const) {
      expect(
        await canvasScope.resolveScopedCanvasTarget(org.orgId, kind, 'missing-id', db),
      ).toBeNull();
    }

    const privateProg = one(
      await db
        .insert(schema.program)
        .values({
          organizationId: org.orgId,
          teamId: org.teamId,
          name: 'Secret Program',
          statusId: org.statuses.programId,
          status: org.statuses.programKey,
          visibility: 'private',
        })
        .returning({ id: schema.program.id }),
    );
    expect(
      await canvasScope.resolveScopedCanvasTarget(org.orgId, 'program', privateProg.id, db),
    ).toBeNull();

    const privateTeam = one(
      await db
        .insert(schema.team)
        .values({
          organizationId: org.orgId,
          name: 'Private Team',
          key: 'PRVT',
          visibility: 'private',
        })
        .returning({ id: schema.team.id }),
    );
    expect(
      await canvasScope.resolveScopedCanvasTarget(org.orgId, 'team', privateTeam.id, db),
    ).toBeNull();
  });

  it('resolves a teamless on_track project and an empty initiative with no health set', async () => {
    const org = await seedScopeOrg();
    const soloProj = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: org.orgId,
          teamId: null,
          name: 'Teamless Project',
          statusId: org.statuses.projectId,
          status: org.statuses.projectKey,
          health: 'on_track',
          visibility: 'public',
        })
        .returning({ id: schema.project.id }),
    );
    const soloScope = await canvasScope.resolveScopedCanvasTarget(
      org.orgId,
      'project',
      soloProj.id,
      db,
    );
    expect(soloScope?.teamIdsForCycle).toEqual([]);
    expect(soloScope?.health.value).toBe('on_track');

    const emptyInit = one(
      await db
        .insert(schema.initiative)
        .values({
          organizationId: org.orgId,
          leadTeamId: null,
          name: 'Empty Initiative',
          statusId: org.statuses.initiativeId,
          status: org.statuses.initiativeKey,
          health: null,
        })
        .returning({ id: schema.initiative.id }),
    );
    const emptyInitBinding = await createBindingRow(
      org,
      'C_INIT_EMPTY',
      'initiative',
      emptyInit.id,
    );
    const emptyInitSnap = await canvasSnapshot.loadWorkObjectCanvasSnapshot(emptyInitBinding, {
      database: db,
      webOrigin: `${WEB_ORIGIN}/`,
      now: FIXED_NOW,
    });
    expect(emptyInitSnap?.activeCycle).toBeNull();
    expect(emptyInitSnap?.milestones).toEqual([]);
    expect(emptyInitSnap?.openDeliverables).toEqual([]);
    expect(emptyInitSnap?.blockers).toEqual([]);
    expect(emptyInitSnap?.health.label).toBe('No health set');
    expect(emptyInitSnap?.targetUrl).toBe(
      `${WEB_ORIGIN}/orgs/${org.orgId}/initiatives/${emptyInit.id}`,
    );
  });
});

describe('canvas-snapshot branches', () => {
  it('loads multi-project initiative milestones, program tasks/deliverables, and team scopes', async () => {
    const org = await seedScopeOrg();
    const projA = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: org.orgId,
          teamId: org.teamId,
          name: 'Linked Project A',
          statusId: org.statuses.projectId,
          status: org.statuses.projectKey,
          visibility: 'public',
        })
        .returning({ id: schema.project.id }),
    );
    const projB = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: org.orgId,
          teamId: null,
          name: 'Linked Project B',
          statusId: org.statuses.projectId,
          status: org.statuses.projectKey,
          visibility: 'public',
        })
        .returning({ id: schema.project.id }),
    );
    const publicProg = one(
      await db
        .insert(schema.program)
        .values({
          organizationId: org.orgId,
          teamId: null,
          name: 'Public Program',
          statusId: org.statuses.programId,
          status: org.statuses.programKey,
          health: 'off_track',
          visibility: 'public',
        })
        .returning({ id: schema.program.id }),
    );
    await db
      .update(schema.project)
      .set({ programId: publicProg.id })
      .where(eq(schema.project.id, projA.id));
    await db
      .update(schema.project)
      .set({ programId: publicProg.id })
      .where(eq(schema.project.id, projB.id));
    await db.insert(schema.milestone).values({
      organizationId: org.orgId,
      projectId: projA.id,
      name: 'Multi-project Milestone',
      targetDate: new Date('2027-02-01T00:00:00.000Z'),
    });
    const linkedInit = one(
      await db
        .insert(schema.initiative)
        .values({
          organizationId: org.orgId,
          leadTeamId: org.teamId,
          name: 'Linked Initiative',
          statusId: org.statuses.initiativeId,
          status: org.statuses.initiativeKey,
          health: 'at_risk',
        })
        .returning({ id: schema.initiative.id }),
    );
    await db.insert(schema.initiativeProject).values([
      { organizationId: org.orgId, initiativeId: linkedInit.id, projectId: projA.id },
      { organizationId: org.orgId, initiativeId: linkedInit.id, projectId: projB.id },
    ]);

    const initBinding = await createBindingRow(org, 'C_INIT_FULL', 'initiative', linkedInit.id);
    const initSnap = await canvasSnapshot.loadWorkObjectCanvasSnapshot(initBinding, {
      database: db,
    });
    expect(initSnap?.milestones[0]?.projectName).toBe('Linked Project A');

    const progTask = await seedTask(db, schema, org.statuses.taskId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      programId: publicProg.id,
      title: 'Program Task',
      state: 'todo',
      visibility: 'public',
    });
    await db.insert(schema.attachment).values({
      organizationId: org.orgId,
      subjectType: 'task',
      subjectId: progTask.id,
      kind: 'url',
      title: 'Task Deliverable',
      url: 'https://example.com/task-doc',
      purpose: 'decision',
      createdBy: org.humanActorId,
    });
    const progBinding = await createBindingRow(org, 'C_PROG', 'program', publicProg.id);
    const progSnap = await canvasSnapshot.loadWorkObjectCanvasSnapshot(progBinding, {
      database: db,
      webOrigin: WEB_ORIGIN,
      now: FIXED_NOW,
    });
    expect(progSnap?.openDeliverables.some((item) => item.title === 'Task Deliverable')).toBe(true);
    expect(progSnap?.openDeliverables.some((item) => item.title === 'Program Task')).toBe(true);

    const teamBinding = await createBindingRow(org, 'C_TEAM', 'team', org.teamId);
    const teamSnap = await canvasSnapshot.loadWorkObjectCanvasSnapshot(teamBinding, {
      database: db,
      webOrigin: WEB_ORIGIN,
      now: FIXED_NOW,
    });
    expect(teamSnap?.health.label).toBe('Team status');
    expect(teamSnap?.targetUrl).toBe(`${WEB_ORIGIN}/orgs/${org.orgId}/teams/${org.teamId}`);
  });

  it('caps attachments at MAX_CANVAS_LIST_ITEMS and returns null for archived organizations', async () => {
    const org = await seedScopeOrg();
    const cappedProj = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: org.orgId,
          teamId: org.teamId,
          name: 'Capped Attachments',
          statusId: org.statuses.projectId,
          status: org.statuses.projectKey,
          visibility: 'public',
        })
        .returning({ id: schema.project.id }),
    );
    await db.insert(schema.attachment).values(
      Array.from({ length: 13 }, (_, idx) => ({
        organizationId: org.orgId,
        subjectType: 'project' as const,
        subjectId: cappedProj.id,
        kind: 'url' as const,
        title: `Doc ${String(idx)}`,
        url: `https://example.com/doc-${String(idx)}`,
        purpose: 'decision' as const,
        createdBy: org.humanActorId,
      })),
    );
    const cappedBinding = await createBindingRow(org, 'C_CAP', 'project', cappedProj.id);
    const cappedSnap = await canvasSnapshot.loadWorkObjectCanvasSnapshot(cappedBinding, {
      database: db,
      webOrigin: WEB_ORIGIN,
      now: FIXED_NOW,
    });
    expect(cappedSnap?.openDeliverables).toHaveLength(12);

    const archivedOrg = await seedScopeOrg();
    await db
      .update(schema.organization)
      .set({ archivedAt: FIXED_NOW })
      .where(eq(schema.organization.id, archivedOrg.orgId));
    const archivedBinding = await createBindingRow(
      archivedOrg,
      'C_ARCH',
      'team',
      archivedOrg.teamId,
    );
    expect(
      await canvasSnapshot.loadWorkObjectCanvasSnapshot(archivedBinding, { database: db }),
    ).toBeNull();
  });
});
