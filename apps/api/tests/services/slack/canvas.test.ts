/**
 * `@docket/api` — Living read-only Slack Canvas rendering, sanitization, privacy, create/edit
 * synchronization, Paid entitlement enforcement, and read-only boundary tests.
 */
import { MockSlackClient } from '@docket/integrations';
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import { ProductRequiredError } from '../../../src/error';
import type * as CanvasModule from '../../../src/services/slack/canvas';
import type * as BindingsModule from '../../../src/services/slack/channel-bindings';
import { getDb, one, seedTask, seedTaskAccessOrg } from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

type StatusLookup = Parameters<typeof seedTask>[2];

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let canvas!: typeof CanvasModule;
let bindings!: typeof BindingsModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  canvas = await import('../../../src/services/slack/canvas');
  bindings = await import('../../../src/services/slack/channel-bindings');
});

const FIXED_NOW = new Date('2026-12-29T12:00:00.000Z');
const WEB_ORIGIN = 'https://app.docket.test';

interface SeededCanvasProject {
  readonly orgId: string;
  readonly teamId: string;
  readonly humanActorId: string;
  readonly slackTeamId: string;
  readonly projectId: string;
  readonly statusLookup: StatusLookup;
  readonly bindingId: string;
  readonly channelId: string;
  readonly openTaskId: string;
  readonly blockerTaskId: string;
  readonly privateTaskId: string;
  readonly milestoneId: string;
}

interface SeedCanvasProjectOptions {
  readonly freePlan?: boolean;
  readonly canvasEnabled?: boolean;
  readonly projectVisibility?: 'public' | 'private';
  readonly isPersonal?: boolean;
  readonly vocabularyPreset?: 'marketing' | 'agency' | 'startup';
}

async function applyOrgOptions(orgId: string, options?: SeedCanvasProjectOptions): Promise<void> {
  if (options?.freePlan) {
    await db
      .delete(schema.organizationProductEntitlement)
      .where(eq(schema.organizationProductEntitlement.organizationId, orgId));
  }
  const orgPatch: Partial<typeof schema.organization.$inferInsert> = {};
  if (options?.isPersonal) orgPatch.isPersonal = true;
  if (options?.vocabularyPreset) orgPatch.vocabulary = { preset: options.vocabularyPreset };
  if (Object.keys(orgPatch).length > 0) {
    await db.update(schema.organization).set(orgPatch).where(eq(schema.organization.id, orgId));
  }
}

async function seedCanvasProject(options?: SeedCanvasProjectOptions): Promise<SeededCanvasProject> {
  const base = await seedTaskAccessOrg(db, schema);
  await applyOrgOptions(base.orgId, options);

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
          account: 'Canvas Test Workspace',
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
  const projStatus = statuses.find((entry) => entry.entityType === 'project');
  if (!projStatus) throw new Error('Missing project workStatus');

  const proj = one(
    await db
      .insert(schema.project)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        name: 'Q1 Conference',
        statusId: projStatus.id,
        status: projStatus.key,
        health: 'at_risk',
        visibility: options?.projectVisibility ?? 'public',
      })
      .returning({ id: schema.project.id }),
  );

  await db.insert(schema.cycle).values({
    organizationId: base.orgId,
    teamId: base.teamId,
    number: 12,
    name: 'Booth Sprint',
    startsAt: new Date('2026-12-22T00:00:00.000Z'),
    endsAt: new Date('2027-01-05T00:00:00.000Z'),
    status: 'active',
  });

  const ms = one(
    await db
      .insert(schema.milestone)
      .values({
        organizationId: base.orgId,
        projectId: proj.id,
        name: 'Shipping Cutoff',
        targetDate: new Date('2027-01-04T00:00:00.000Z'),
      })
      .returning({ id: schema.milestone.id }),
  );

  const openTask = await seedTask(db, schema, base.statusId, {
    organizationId: base.orgId,
    teamId: base.teamId,
    projectId: proj.id,
    title: 'Finalize booth manifest <!channel>',
    state: 'todo',
    assigneeId: base.humanActorId,
    dueDate: new Date('2027-01-03T00:00:00.000Z'),
    visibility: 'public',
  });
  const blockerTask = await seedTask(db, schema, base.statusId, {
    organizationId: base.orgId,
    teamId: base.teamId,
    projectId: proj.id,
    title: 'Approve freight invoice',
    state: 'todo',
    visibility: 'public',
  });
  const privateTask = await seedTask(db, schema, base.statusId, {
    organizationId: base.orgId,
    teamId: base.teamId,
    projectId: proj.id,
    title: 'SECRET EXECUTIVE COMP REVIEW',
    state: 'todo',
    visibility: 'private',
  });
  const openTaskId = openTask.id;
  const blockerTaskId = blockerTask.id;
  const privateTaskId = privateTask.id;

  await db.insert(schema.taskDependency).values([
    {
      organizationId: base.orgId,
      blockingTaskId: blockerTaskId,
      blockedTaskId: openTaskId,
    },
    {
      organizationId: base.orgId,
      blockingTaskId: privateTaskId,
      blockedTaskId: openTaskId,
    },
  ]);

  await db.insert(schema.attachment).values({
    organizationId: base.orgId,
    subjectType: 'project',
    subjectId: proj.id,
    kind: 'url',
    title: 'Floorplan Deck',
    url: 'https://example.com/floorplan',
    purpose: 'decision',
    createdBy: base.humanActorId,
  });

  const channelId = 'C_CANVAS';
  const bindingRow = one(
    await db
      .insert(schema.slackChannelBinding)
      .values({
        organizationId: base.orgId,
        integrationId: intg.id,
        teamId: slackTeamId,
        channelId,
        channelName: 'q1-conference',
        targetKind: 'project',
        targetId: proj.id,
        broadcastMode: 'contextual',
        canvasEnabled: options?.canvasEnabled ?? true,
        createdBy: base.humanActorId,
      })
      .returning({ id: schema.slackChannelBinding.id }),
  );

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    humanActorId: base.humanActorId,
    slackTeamId,
    projectId: proj.id,
    statusLookup: base.statusId,
    bindingId: bindingRow.id,
    channelId,
    openTaskId,
    blockerTaskId,
    privateTaskId,
    milestoneId: ms.id,
  };
}

describe('renderWorkObjectCanvasMarkdown', () => {
  it('renders health, active Cycle, milestones, deliverables, blockers, vocab labels, and links while sanitizing untrusted text and omitting private items', () => {
    const markdown = canvas.renderWorkObjectCanvasMarkdown({
      organizationId: 'org-1',
      targetKind: 'project',
      targetId: 'proj-1',
      targetName: 'Spring Launch <!here> [spoof](https://evil.example)',
      targetUrl: `${WEB_ORIGIN}/orgs/org-1/projects/proj-1`,
      vocabulary: { preset: 'marketing' },
      health: { value: 'at_risk', label: 'At risk', statusName: 'In flight' },
      activeCycle: {
        id: 'cyc-1',
        number: 7,
        name: 'Launch Sprint <!everyone>',
        startsAt: new Date('2026-12-22T00:00:00.000Z'),
        endsAt: new Date('2027-01-05T00:00:00.000Z'),
        url: `${WEB_ORIGIN}/orgs/org-1/cycles/cyc-1`,
      },
      milestones: [
        {
          id: 'm1',
          name: 'Press Embargo',
          targetDate: new Date('2027-01-02T00:00:00.000Z'),
          projectName: null,
          url: `${WEB_ORIGIN}/orgs/org-1/projects/proj-1/milestones/m1`,
        },
        {
          id: 'm2',
          name: 'PRIVATE MILESTONE',
          targetDate: null,
          projectName: null,
          url: `${WEB_ORIGIN}/orgs/org-1/projects/proj-1/milestones/m2`,
          isPrivate: true,
        },
      ],
      openDeliverables: [
        {
          id: 'd1',
          kind: 'deliverable',
          title: 'Hero Banner',
          status: 'decision',
          ownerName: 'Priya',
          dueDate: new Date('2027-01-01T00:00:00.000Z'),
          url: `${WEB_ORIGIN}/orgs/org-1/library/deliverables/d1`,
        },
        {
          id: 'd2',
          kind: 'task',
          title: 'PRIVATE TASK TITLE',
          status: 'Open',
          ownerName: null,
          dueDate: null,
          url: `${WEB_ORIGIN}/orgs/org-1/tasks/d2`,
          isPrivate: true,
        },
      ],
      blockers: [
        {
          id: 'b1',
          blockedTitle: 'Hero Banner',
          blockedUrl: `${WEB_ORIGIN}/orgs/org-1/tasks/t1`,
          blockingTitle: 'Legal sign-off <!channel>',
          blockingStatus: 'In review',
          blockingUrl: `${WEB_ORIGIN}/orgs/org-1/tasks/t2`,
        },
        {
          id: 'b2',
          blockedTitle: 'PRIVATE BLOCKER',
          blockedUrl: `${WEB_ORIGIN}/orgs/org-1/tasks/p1`,
          blockingTitle: 'SECRET',
          blockingStatus: 'Open',
          blockingUrl: `${WEB_ORIGIN}/orgs/org-1/tasks/p2`,
          isPrivate: true,
        },
      ],
      syncedAt: FIXED_NOW,
    });

    expect(markdown).toContain('# Launch:');
    expect(markdown).toContain('## Active Quarter');
    expect(markdown).toContain('Read-only view synced from Docket');
    expect(markdown).toContain('Edits made in this Canvas do not write back to Docket.');
    expect(markdown).toContain('🟡 At risk · Status: In flight');
    expect(markdown).toContain('[Launch Sprint \\[everyone\\]]');
    expect(markdown).toContain('[Press Embargo]');
    expect(markdown).toContain('[Deliverable] [Hero Banner]');
    expect(markdown).toContain('Legal sign-off \\[channel\\]');
    expect(markdown).toContain(`${WEB_ORIGIN}/orgs/org-1/projects/proj-1`);
    expect(markdown).not.toContain('<!here>');
    expect(markdown).not.toContain('<!channel>');
    expect(markdown).not.toContain('<!everyone>');
    expect(markdown).not.toContain('[spoof](https://evil.example)');
    expect(markdown).not.toContain('PRIVATE MILESTONE');
    expect(markdown).not.toContain('PRIVATE TASK TITLE');
    expect(markdown).not.toContain('PRIVATE BLOCKER');
  });
});

describe('syncChannelCanvas', () => {
  it('creates a Canvas on first sync, persists canvasId, updates in place on subsequent sync, omits private items, and stays strictly read-only', async () => {
    const seeded = await seedCanvasProject({ vocabularyPreset: 'marketing' });
    const mockSlack = new MockSlackClient();

    const first = await canvas.syncChannelCanvas(
      {
        organizationId: seeded.orgId,
        teamId: seeded.slackTeamId,
        channelId: seeded.channelId,
        webOrigin: WEB_ORIGIN,
        now: FIXED_NOW,
      },
      { slackClient: mockSlack, database: db },
    );

    expect(first.status).toBe('created');
    expect(first.canvasId).toBe('F_CANVAS_MOCK_1');
    expect(first.markdown).toContain('# Launch: Q1 Conference');
    expect(first.markdown).toContain('Booth Sprint');
    expect(first.markdown).toContain('Shipping Cutoff');
    expect(first.markdown).toContain('Floorplan Deck');
    expect(first.markdown).toContain('Approve freight invoice');
    expect(first.markdown).not.toContain('<!channel>');
    expect(first.markdown).not.toContain('SECRET EXECUTIVE COMP REVIEW');
    expect(mockSlack.calls.map((c) => c.method)).toEqual(['canvases.create']);

    const savedBinding = await bindings.getChannelBindingForChannel(
      seeded.orgId,
      seeded.slackTeamId,
      seeded.channelId,
      db,
    );
    expect(savedBinding?.canvasId).toBe('F_CANVAS_MOCK_1');

    const second = await canvas.syncChannelCanvas(
      {
        organizationId: seeded.orgId,
        teamId: seeded.slackTeamId,
        channelId: seeded.channelId,
        webOrigin: WEB_ORIGIN,
        now: new Date('2026-12-29T12:05:00.000Z'),
      },
      { slackClient: mockSlack, database: db },
    );

    expect(second.status).toBe('updated');
    expect(second.canvasId).toBe('F_CANVAS_MOCK_1');
    expect(mockSlack.calls.map((c) => c.method)).toEqual(['canvases.create', 'canvases.edit']);

    const [projAfter] = await db
      .select({ name: schema.project.name, health: schema.project.health })
      .from(schema.project)
      .where(eq(schema.project.id, seeded.projectId));
    expect(projAfter).toEqual({ name: 'Q1 Conference', health: 'at_risk' });

    const [taskAfter] = await db
      .select({ title: schema.task.title })
      .from(schema.task)
      .where(eq(schema.task.id, seeded.openTaskId));
    expect(taskAfter?.title).toBe('Finalize booth manifest <!channel>');
  });

  it('rejects sync on Free plan without calling Slack', async () => {
    const seeded = await seedCanvasProject({ freePlan: true, canvasEnabled: true });
    const mockSlack = new MockSlackClient();

    await expect(
      canvas.syncChannelCanvas(
        {
          organizationId: seeded.orgId,
          teamId: seeded.slackTeamId,
          channelId: seeded.channelId,
          webOrigin: WEB_ORIGIN,
          now: FIXED_NOW,
        },
        { slackClient: mockSlack, database: db },
      ),
    ).rejects.toBeInstanceOf(ProductRequiredError);

    expect(mockSlack.calls).toHaveLength(0);
  });

  it('skips sync when canvasEnabled is false or target is private or org is personal', async () => {
    const disabled = await seedCanvasProject({ canvasEnabled: false });
    const privateProj = await seedCanvasProject({ projectVisibility: 'private' });
    const personalOrg = await seedCanvasProject({ isPersonal: true });
    const mockSlack = new MockSlackClient();

    const r1 = await canvas.syncChannelCanvas(
      {
        organizationId: disabled.orgId,
        teamId: disabled.slackTeamId,
        channelId: disabled.channelId,
        webOrigin: WEB_ORIGIN,
      },
      { slackClient: mockSlack, database: db },
    );
    expect(r1.status).toBe('skipped');
    expect(r1.reason).toBe('canvas_disabled');

    const r2 = await canvas.syncChannelCanvas(
      {
        organizationId: privateProj.orgId,
        teamId: privateProj.slackTeamId,
        channelId: privateProj.channelId,
        webOrigin: WEB_ORIGIN,
      },
      { slackClient: mockSlack, database: db },
    );
    expect(r2.status).toBe('skipped');
    expect(r2.reason).toBe('target_unavailable');

    const r3 = await canvas.syncChannelCanvas(
      {
        organizationId: personalOrg.orgId,
        teamId: personalOrg.slackTeamId,
        channelId: personalOrg.channelId,
        webOrigin: WEB_ORIGIN,
      },
      { slackClient: mockSlack, database: db },
    );
    expect(r3.status).toBe('skipped');
    expect(r3.reason).toBe('target_unavailable');

    expect(mockSlack.calls).toHaveLength(0);
  });
});
