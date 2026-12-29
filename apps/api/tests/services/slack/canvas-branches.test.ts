/**
 * `@docket/api` — Branch coverage tests for Slack Canvas rendering, error mapping,
 * and bot client resolution (`canvas.ts`).
 */
import { MockSlackClient, SlackApiError } from '@docket/integrations';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import { ApiError } from '../../../src/error';
import { sealCredential } from '../../../src/lib/credentials';
import type * as CanvasModule from '../../../src/services/slack/canvas';
import { getDb, one, seedTaskAccessOrg } from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let canvas!: typeof CanvasModule;

const FIXED_NOW = new Date('2026-12-29T12:00:00.000Z');
const WEB_ORIGIN = 'https://app.docket.test';

interface EntityStatuses {
  readonly projectId: string;
  readonly projectKey: string;
}

interface OrgSeedResult {
  readonly orgId: string;
  readonly teamId: string;
  readonly humanActorId: string;
  readonly userId: string;
  readonly slackTeamId: string;
  readonly integrationId: string;
  readonly statuses: EntityStatuses;
}

interface ErrorCase {
  readonly err: unknown;
  readonly expectedStatus: number;
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  canvas = await import('../../../src/services/slack/canvas');
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function seedCanvasOrg(): Promise<OrgSeedResult> {
  const base = await seedTaskAccessOrg(db, schema);
  const [actorRow] = await db
    .select({ userId: schema.actor.userId })
    .from(schema.actor)
    .where(eq(schema.actor.id, base.humanActorId));
  let userId = actorRow?.userId ?? null;
  if (!userId) {
    const email = `canvas-${base.orgId}@example.test`;
    const userRow = one(
      await db
        .insert(schema.user)
        .values({ name: 'Canvas User', email, emailVerified: true })
        .returning({ id: schema.user.id }),
    );
    userId = userRow.id;
    await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, base.humanActorId));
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
          account: 'Canvas Branch Workspace',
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
  const projStatus = statusRows.find((entry) => entry.entityType === 'project');
  if (!projStatus) throw new Error('Missing project workStatus');

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    humanActorId: base.humanActorId,
    userId,
    slackTeamId,
    integrationId: intg.id,
    statuses: { projectId: projStatus.id, projectKey: projStatus.key },
  };
}

function baseSnapshot(
  overrides: Partial<CanvasModule.WorkObjectCanvasSnapshot> = {},
): CanvasModule.WorkObjectCanvasSnapshot {
  return {
    organizationId: 'org-1',
    targetKind: 'project',
    targetId: 'proj-1',
    targetName: 'Launch Alpha',
    targetUrl: `${WEB_ORIGIN}/orgs/org-1/projects/proj-1`,
    vocabulary: null,
    health: { value: null, label: '', statusName: null },
    activeCycle: null,
    milestones: [],
    openDeliverables: [],
    blockers: [],
    syncedAt: FIXED_NOW,
    ...overrides,
  };
}

async function createProjectBinding(
  org: OrgSeedResult,
  channelId: string,
  name: string,
): Promise<void> {
  const proj = one(
    await db
      .insert(schema.project)
      .values({
        organizationId: org.orgId,
        teamId: org.teamId,
        name,
        statusId: org.statuses.projectId,
        status: org.statuses.projectKey,
        visibility: 'public',
      })
      .returning({ id: schema.project.id }),
  );
  await db.insert(schema.slackChannelBinding).values({
    organizationId: org.orgId,
    integrationId: org.integrationId,
    teamId: org.slackTeamId,
    channelId,
    channelName: channelId.toLowerCase(),
    targetKind: 'project',
    targetId: proj.id,
    broadcastMode: 'contextual',
    canvasEnabled: true,
    canvasId: null,
    createdBy: org.humanActorId,
  });
}

describe('renderWorkObjectCanvasMarkdown branches', () => {
  it('handles empty sections, null cycle, missing health labels, unsafe URLs, and empty labels', () => {
    const md = canvas.renderWorkObjectCanvasMarkdown(
      baseSnapshot({
        targetUrl: 'javascript:alert(1)',
        health: { value: null, label: '', statusName: null },
        activeCycle: null,
        milestones: [],
        openDeliverables: [],
        blockers: [],
      }),
    );

    expect(md).toContain('Open in Docket');
    expect(md).not.toContain('javascript:');
    expect(md).toContain('⚪ No health set');
    expect(md).toContain('No active cycle.');
    expect(md).toContain('No upcoming milestones.');
    expect(md).toContain('No open items.');
    expect(md).toContain('No active blockers.');
  });

  it('uses default health labels, fallback cycle name, http URL sanitization, and Untitled link label', () => {
    const onTrack = canvas.renderWorkObjectCanvasMarkdown(
      baseSnapshot({
        health: { value: 'on_track', label: '', statusName: null },
        activeCycle: {
          id: 'cyc-1',
          number: 4,
          name: null,
          startsAt: new Date('2026-12-22T00:00:00.000Z'),
          endsAt: new Date('2027-01-05T00:00:00.000Z'),
          url: 'http://example.com/cycle (1) ',
        },
        milestones: [
          {
            id: 'm1',
            name: '   ',
            targetDate: null,
            projectName: 'Core',
            url: 'https://example.com/m1',
          },
          {
            id: 'm2',
            name: 'Plain Milestone',
            targetDate: null,
            projectName: null,
            url: 'ftp://example.com/invalid',
          },
          {
            id: 'm3',
            name: 'Dated With Project',
            targetDate: new Date('2027-01-10T00:00:00.000Z'),
            projectName: 'Growth',
            url: 'https://example.com/m3',
          },
        ],
        openDeliverables: [
          {
            id: 't1',
            kind: 'task',
            title: 'Bare task',
            status: null,
            ownerName: null,
            dueDate: null,
            url: 'https://example.com/t1',
          },
        ],
        blockers: [
          {
            id: 'b1',
            blockedTitle: 'Task A',
            blockedUrl: 'https://example.com/a',
            blockingTitle: 'Task B',
            blockingStatus: null,
            blockingUrl: 'https://example.com/b',
          },
        ],
      }),
    );

    expect(onTrack).toContain('🟢 On track');
    expect(onTrack).toContain('[Cycle 4](http://example.com/cycle%281%29)');
    expect(onTrack).toContain('[Untitled](https://example.com/m1) — · Core');
    expect(onTrack).toContain('- Plain Milestone\n');
    expect(onTrack).toContain('Due Jan 10 · Growth');
    expect(onTrack).toContain('- [Bare task](https://example.com/t1)\n');
    expect(onTrack).not.toContain('(null)');

    const offTrack = canvas.renderWorkObjectCanvasMarkdown(
      baseSnapshot({
        health: { value: 'off_track', label: '', statusName: 'Blocked' },
        activeCycle: {
          id: 'cyc-2',
          number: 5,
          name: 'Null Dates Cycle',
          startsAt: null as unknown as Date,
          endsAt: null as unknown as Date,
          url: 'https://example.com/c2',
        },
        milestones: [
          {
            id: 'mp',
            name: 'Hidden',
            targetDate: null,
            projectName: null,
            url: 'https://example.com/mp',
            isPrivate: true,
          },
        ],
      }),
    );
    expect(offTrack).toContain('🔴 Off track · Status: Blocked');
    expect(offTrack).toContain(' —  to ');
    expect(offTrack).toContain('No upcoming milestones.');

    const nonBlankHealth = canvas.renderWorkObjectCanvasMarkdown(
      baseSnapshot({ health: { value: null, label: 'Team status', statusName: 'Active' } }),
    );
    expect(nonBlankHealth).toContain('⚪ Team status · Status: Active');
  });
});

describe('resolveSlackBotClientForOrg branches', () => {
  it('throws 409 when integration is disconnected or missing', async () => {
    const org = await seedCanvasOrg();
    await db
      .update(schema.integration)
      .set({ status: 'disconnected' })
      .where(eq(schema.integration.id, org.integrationId));

    await expect(
      canvas.resolveSlackBotClientForOrg(org.orgId, org.slackTeamId, db),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('throws 409 when bot account token is missing', async () => {
    const org = await seedCanvasOrg();
    await expect(
      canvas.resolveSlackBotClientForOrg(org.orgId, org.slackTeamId, db),
    ).rejects.toMatchObject({ status: 409 });
  });

  it('returns a RealSlackClient when a sealed bot account token exists', async () => {
    const org = await seedCanvasOrg();
    await db.insert(schema.account).values({
      userId: org.userId,
      providerId: 'slack',
      accountId: `bot:${org.slackTeamId}`,
      accessToken: sealCredential('xoxb-branch-test-token'),
      scope: 'canvases:write',
    });

    const client = await canvas.resolveSlackBotClientForOrg(org.orgId, org.slackTeamId, db);
    expect(client).toBeDefined();
    expect(typeof client.canvasesCreate).toBe('function');
  });
});

describe('syncChannelCanvas error mapping and edge branches', () => {
  it('skips when binding does not exist', async () => {
    const org = await seedCanvasOrg();
    const res = await canvas.syncChannelCanvas(
      { organizationId: org.orgId, teamId: org.slackTeamId, channelId: 'C_MISSING' },
      { database: db, slackClient: new MockSlackClient() },
    );
    expect(res).toMatchObject({ status: 'skipped', canvasId: null, reason: 'target_unavailable' });
  });

  it('maps SlackApiError variants and rethrows unknown errors on create and edit', async () => {
    const org = await seedCanvasOrg();
    await createProjectBinding(org, 'C_ERR', 'A'.repeat(280));

    const cases: readonly ErrorCase[] = [
      { err: new SlackApiError('canvases.create', 'some_limit', 429), expectedStatus: 429 },
      { err: new SlackApiError('canvases.create', 'ratelimited', 200), expectedStatus: 429 },
      { err: new SlackApiError('canvases.create', 'invalid_auth', 200), expectedStatus: 409 },
      { err: new SlackApiError('canvases.create', 'token_revoked', 200), expectedStatus: 409 },
      { err: new SlackApiError('canvases.create', 'missing_scope', 200), expectedStatus: 409 },
      { err: new SlackApiError('canvases.create', 'unauthorized', 401), expectedStatus: 409 },
      { err: new SlackApiError('canvases.create', 'internal_error', 500), expectedStatus: 502 },
    ];

    for (const testCase of cases) {
      const failingClient = new MockSlackClient();
      failingClient.canvasesCreate = vi.fn().mockRejectedValue(testCase.err);
      await expect(
        canvas.syncChannelCanvas(
          {
            organizationId: org.orgId,
            teamId: org.slackTeamId,
            channelId: 'C_ERR',
            webOrigin: WEB_ORIGIN,
            now: FIXED_NOW,
          },
          { database: db, slackClient: failingClient },
        ),
      ).rejects.toSatisfy(
        (caught: unknown) =>
          caught instanceof ApiError && caught.status === testCase.expectedStatus,
      );
    }

    const boom = new Error('unexpected network failure');
    const boomClient = new MockSlackClient();
    boomClient.canvasesCreate = vi.fn().mockRejectedValue(boom);
    await expect(
      canvas.syncChannelCanvas(
        { organizationId: org.orgId, teamId: org.slackTeamId, channelId: 'C_ERR' },
        { database: db, slackClient: boomClient },
      ),
    ).rejects.toBe(boom);
  });

  it('resolves the bot client automatically when slackClient dep is omitted', async () => {
    const org = await seedCanvasOrg();
    await db.insert(schema.account).values({
      userId: org.userId,
      providerId: 'slack',
      accountId: `bot:${org.slackTeamId}`,
      accessToken: sealCredential('xoxb-auto-resolve'),
      scope: 'canvases:write',
    });
    await createProjectBinding(org, 'C_AUTO', 'Auto Client Launch');

    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        new Response(JSON.stringify({ ok: true, canvas_id: 'F_REAL_1' }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      ),
    );

    const outcome = await canvas.syncChannelCanvas(
      {
        organizationId: org.orgId,
        teamId: org.slackTeamId,
        channelId: 'C_AUTO',
        webOrigin: WEB_ORIGIN,
        now: FIXED_NOW,
      },
      { database: db },
    );
    expect(outcome.status).toBe('created');
    expect(outcome.canvasId).toBe('F_REAL_1');
  });
});
