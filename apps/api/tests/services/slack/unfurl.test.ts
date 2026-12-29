/**
 * `@docket/api` — Slack link unfurling tests (URL parsing, public cards, privacy fallbacks).
 */
import { MockSlackClient } from '@docket/integrations';
import { assertDefined } from '@docket/test-utils';
import { and, eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type * as UnfurlModule from '../../../src/services/slack/unfurl';
import {
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
  seedUserWithHub,
} from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

const WEB_HOST = 'app.docket.test';
const ORIGIN = `https://${WEB_HOST}`;
const NOW_MS = Date.parse('2026-12-28T18:00:00.000Z');

type StatusLookup = Parameters<typeof seedTask>[2];

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let unfurl!: typeof UnfurlModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  unfurl = await import('../../../src/services/slack/unfurl');
});

interface SeedSlackWorkspaceOptions {
  readonly isPersonal?: boolean;
  readonly slackTeamId?: string;
  readonly vocabularyPreset?: 'startup' | 'agency' | 'marketing';
  readonly orgName?: string;
}

interface SeededWorkspace {
  readonly orgId: string;
  readonly teamId: string;
  readonly statusId: StatusLookup;
  readonly projectStatusId: string;
  readonly projectStatusKey: string;
  readonly programStatusId: string;
  readonly programStatusKey: string;
  readonly initiativeStatusId: string;
  readonly initiativeStatusKey: string;
  readonly humanActorId: string;
  readonly slackUserId: string;
  readonly slackTeamId: string;
  readonly integrationId: string;
}

async function seedSlackWorkspace(options?: SeedSlackWorkspaceOptions): Promise<SeededWorkspace> {
  const base = await seedTaskAccessOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Workspace Owner');
  const slackTeamId = options?.slackTeamId ?? `T-${base.orgId.slice(-6)}`;
  const slackUserId = `U-${base.orgId.slice(-6)}`;

  const orgPatch: Partial<typeof schema.organization.$inferInsert> = {
    ...(options?.isPersonal ? { isPersonal: true } : {}),
    ...(options?.orgName ? { name: options.orgName } : {}),
    ...(options?.vocabularyPreset ? { vocabulary: { preset: options.vocabularyPreset } } : {}),
  };
  if (Object.keys(orgPatch).length > 0) {
    await db
      .update(schema.organization)
      .set(orgPatch)
      .where(eq(schema.organization.id, base.orgId));
  }

  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, base.humanActorId));
  await db.insert(schema.account).values({
    accountId: slackUserId,
    providerId: 'slack',
    userId,
    accessToken: 'sealed-test-token',
    scope: 'users.profile:write',
  });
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
          account: 'Test Slack Workspace',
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
  const projectStatus = statusFor('project');
  const programStatus = statusFor('program');
  const initiativeStatus = statusFor('initiative');

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    statusId: base.statusId,
    projectStatusId: projectStatus.id,
    projectStatusKey: projectStatus.key,
    programStatusId: programStatus.id,
    programStatusKey: programStatus.key,
    initiativeStatusId: initiativeStatus.id,
    initiativeStatusKey: initiativeStatus.key,
    humanActorId: base.humanActorId,
    slackUserId,
    slackTeamId,
    integrationId: intg.id,
  };
}

describe('handleSlackLinkShared', () => {
  it('publishes a vocabulary-aware public unfurl card with signed inline actions for a public task', async () => {
    const ws = await seedSlackWorkspace({ vocabularyPreset: 'agency' });
    const proj = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: ws.orgId,
          teamId: ws.teamId,
          name: 'Q1 Launch',
          statusId: ws.projectStatusId,
          status: ws.projectStatusKey,
          visibility: 'public',
        })
        .returning(),
    );
    const taskRow = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      projectId: proj.id,
      assigneeId: ws.humanActorId,
      title: 'Finalize booth <!channel> manifest',
      state: 'todo',
      dueDate: new Date('2027-01-08T00:00:00.000Z'),
      visibility: 'public',
    });

    const client = new MockSlackClient();
    const url = `${ORIGIN}/orgs/${ws.orgId}/tasks/${taskRow.id}`;
    const result = await unfurl.handleSlackLinkShared({
      teamId: ws.slackTeamId,
      channelId: 'C-PUBLIC',
      messageTs: '1766944800.000100',
      slackUserId: ws.slackUserId,
      urls: [url],
      client,
      allowedHosts: [WEB_HOST],
      recordActivityLinks: true,
      channelName: 'launches',
      messageText: `Sharing ${url}`,
      permalink: 'https://slack.example/archives/C-PUBLIC/p1766944800000100',
      database: db,
      nowMs: NOW_MS,
    });

    expect(result).toEqual({ publicUrls: [url], privateUrls: [], ignoredUrls: [] });
    const unfurlCalls = client.calls.filter((call) => call.method === 'chat.unfurl');
    expect(unfurlCalls).toHaveLength(1);
    const payload = unfurlCalls[0]?.payload as {
      unfurls: Record<string, { blocks: readonly Record<string, unknown>[] }>;
    };
    const serialized = JSON.stringify(payload.unfurls[url]);
    expect(serialized).toContain('Task');
    expect(serialized).toContain('Q1 Launch');
    expect(serialized).toContain('Jan 8');
    expect(serialized).toContain('[channel]');
    expect(serialized).not.toContain('<!channel>');
    expect(serialized).toContain('Assign to me');
    expect(serialized).toContain('Change status');
    expect(serialized).toContain('Add to Today');
    expect(serialized).toContain('Start timer');
    expect(serialized).toContain('Open in Docket');
    expect(client.calls.filter((call) => call.method === 'chat.postEphemeral')).toHaveLength(0);

    const events = await db
      .select()
      .from(schema.event)
      .where(
        and(eq(schema.event.organizationId, ws.orgId), eq(schema.event.docketEntityId, taskRow.id)),
      );
    expect(events).toHaveLength(1);
    expect(events[0]?.sourceSystem).toBe('slack');
  });

  it('publishes public unfurls for project, cycle, initiative, program, milestone, deliverable, and view with org vocabulary', async () => {
    const ws = await seedSlackWorkspace({ vocabularyPreset: 'agency' });
    const [init] = await db
      .insert(schema.initiative)
      .values({
        organizationId: ws.orgId,
        name: 'Brand Refresh',
        statusId: ws.initiativeStatusId,
        status: ws.initiativeStatusKey,
        health: 'on_track',
        ownerId: ws.humanActorId,
      })
      .returning();
    const [prog] = await db
      .insert(schema.program)
      .values({
        organizationId: ws.orgId,
        teamId: ws.teamId,
        name: 'Design Ops',
        statusId: ws.programStatusId,
        status: ws.programStatusKey,
        visibility: 'public',
      })
      .returning();
    const [proj] = await db
      .insert(schema.project)
      .values({
        organizationId: ws.orgId,
        programId: assertDefined(prog).id,
        teamId: ws.teamId,
        name: 'Website v3',
        statusId: ws.projectStatusId,
        status: ws.projectStatusKey,
        visibility: 'public',
      })
      .returning();
    const [ms] = await db
      .insert(schema.milestone)
      .values({
        organizationId: ws.orgId,
        projectId: assertDefined(proj).id,
        name: 'Beta Cut',
        targetDate: new Date('2027-02-01T00:00:00.000Z'),
      })
      .returning();
    const [cyc] = await db
      .insert(schema.cycle)
      .values({
        organizationId: ws.orgId,
        teamId: ws.teamId,
        number: 7,
        name: 'Sprint Seven',
        startsAt: new Date('2027-01-01T00:00:00.000Z'),
        endsAt: new Date('2027-01-14T00:00:00.000Z'),
      })
      .returning();
    const [dlv] = await db
      .insert(schema.attachment)
      .values({
        organizationId: ws.orgId,
        subjectType: 'project',
        subjectId: assertDefined(proj).id,
        kind: 'url',
        title: 'Launch Spec',
        url: 'https://docs.example/spec',
        createdBy: ws.humanActorId,
      })
      .returning();
    const [view] = await db
      .insert(schema.savedView)
      .values({
        organizationId: ws.orgId,
        name: 'Public Roadmap',
        scope: 'organization',
        ownerActorId: ws.humanActorId,
      })
      .returning();

    const initUrl = `${ORIGIN}/orgs/${ws.orgId}/initiatives/${assertDefined(init).id}`;
    const progUrl = `${ORIGIN}/orgs/${ws.orgId}/programs/${assertDefined(prog).id}`;
    const projId = assertDefined(proj).id;
    const cycUrl = `${ORIGIN}/orgs/${ws.orgId}/cycles/${assertDefined(cyc).id}`;
    const urls = [
      initUrl,
      progUrl,
      `${ORIGIN}/orgs/${ws.orgId}/projects/${projId}`,
      `${ORIGIN}/orgs/${ws.orgId}/projects/${projId}/milestones/${assertDefined(ms).id}`,
      cycUrl,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${assertDefined(dlv).id}`,
      `${ORIGIN}/orgs/${ws.orgId}/views/${assertDefined(view).id}`,
    ];
    const client = new MockSlackClient();
    const res = await unfurl.handleSlackLinkShared({
      teamId: ws.slackTeamId,
      channelId: 'C-SHARED',
      messageTs: '1766944800.000200',
      slackUserId: ws.slackUserId,
      urls,
      client,
      allowedHosts: [WEB_HOST],
      database: db,
      nowMs: NOW_MS,
    });

    expect(res.publicUrls).toEqual(urls);
    expect(res.privateUrls).toEqual([]);
    const unfurlPayload = assertDefined(
      client.calls.find((c) => c.method === 'chat.unfurl')?.payload,
    ) as { unfurls: Record<string, unknown> };
    expect(JSON.stringify(unfurlPayload.unfurls[initUrl])).toContain('Engagement');
    expect(JSON.stringify(unfurlPayload.unfurls[progUrl])).toContain('Retainer');
    expect(JSON.stringify(unfurlPayload.unfurls[cycUrl])).toContain('Sprint');
  });

  it('never leaks title, owner, or org name for private, personal-workspace, or cross-workspace links', async () => {
    const sharedWs = await seedSlackWorkspace({ orgName: 'Public Studio' });
    const personalWs = await seedSlackWorkspace({
      isPersonal: true,
      slackTeamId: sharedWs.slackTeamId,
      orgName: 'Secret Personal Vault',
    });
    const foreignWs = await seedSlackWorkspace({
      slackTeamId: 'T-FOREIGN-ORG',
      orgName: 'Rival Secret Corp',
    });

    const privateTask = await seedTask(db, schema, sharedWs.statusId, {
      organizationId: sharedWs.orgId,
      teamId: sharedWs.teamId,
      assigneeId: sharedWs.humanActorId,
      title: 'TOP-SECRET-BOARD-MEMO',
      state: 'todo',
      visibility: 'private',
    });
    const personalTask = await seedTask(db, schema, personalWs.statusId, {
      organizationId: personalWs.orgId,
      teamId: personalWs.teamId,
      title: 'PRIVATE-JOURNAL-ENTRY',
      state: 'todo',
      visibility: 'public',
    });
    const foreignProject = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: foreignWs.orgId,
          teamId: foreignWs.teamId,
          name: 'ACQUISITION-CODENAME-ORION',
          statusId: foreignWs.projectStatusId,
          status: foreignWs.projectStatusKey,
          visibility: 'public',
        })
        .returning(),
    );
    const privateView = one(
      await db
        .insert(schema.savedView)
        .values({
          organizationId: sharedWs.orgId,
          name: 'EXECUTIVE-COMP-VIEW',
          scope: 'personal',
          ownerActorId: sharedWs.humanActorId,
        })
        .returning(),
    );

    const urls = [
      `${ORIGIN}/orgs/${sharedWs.orgId}/tasks/${privateTask.id}`,
      `${ORIGIN}/orgs/${personalWs.orgId}/tasks/${personalTask.id}`,
      `${ORIGIN}/orgs/${foreignWs.orgId}/projects/${foreignProject.id}`,
      `${ORIGIN}/orgs/${sharedWs.orgId}/views/${privateView.id}`,
    ];
    const client = new MockSlackClient();
    const res = await unfurl.handleSlackLinkShared({
      teamId: sharedWs.slackTeamId,
      channelId: 'C-SHARED',
      messageTs: '1766944800.000300',
      slackUserId: sharedWs.slackUserId,
      urls,
      client,
      allowedHosts: [WEB_HOST],
      database: db,
      nowMs: NOW_MS,
    });

    expect(res.publicUrls).toEqual([]);
    expect(res.privateUrls).toEqual(urls);
    expect(client.calls.filter((c) => c.method === 'chat.unfurl')).toHaveLength(0);

    const ephemerals = client.calls.filter((c) => c.method === 'chat.postEphemeral');
    expect(ephemerals).toHaveLength(4);
    const allText = JSON.stringify(ephemerals);
    expect(allText).toContain(
      'This link points to a private Docket task. Only you can see this preview.',
    );
    expect(allText).toContain(
      'This link points to a private Docket project. Only you can see this preview.',
    );
    expect(allText).toContain(
      'This link points to a private Docket view. Only you can see this preview.',
    );
    expect(allText).not.toContain('TOP-SECRET-BOARD-MEMO');
    expect(allText).not.toContain('PRIVATE-JOURNAL-ENTRY');
    expect(allText).not.toContain('ACQUISITION-CODENAME-ORION');
    expect(allText).not.toContain('EXECUTIVE-COMP-VIEW');
    expect(allText).not.toContain('Secret Personal Vault');
    expect(allText).not.toContain('Rival Secret Corp');
    expect(allText).not.toContain('Workspace Owner');
  });

  it('blocks public unfurling when the channel is bound to a different organization', async () => {
    const wsA = await seedSlackWorkspace();
    const wsB = await seedSlackWorkspace({ slackTeamId: wsA.slackTeamId });
    await db.insert(schema.slackChannelBinding).values({
      organizationId: wsA.orgId,
      integrationId: wsA.integrationId,
      teamId: wsA.slackTeamId,
      channelId: 'C-BOUND-A',
      channelName: 'team-a',
      targetKind: 'team',
      targetId: wsA.teamId,
    });
    const taskB = await seedTask(db, schema, wsB.statusId, {
      organizationId: wsB.orgId,
      teamId: wsB.teamId,
      title: 'ORG-B-RESTRICTED',
      state: 'todo',
      visibility: 'public',
    });

    const client = new MockSlackClient();
    const url = `${ORIGIN}/orgs/${wsB.orgId}/tasks/${taskB.id}`;
    const res = await unfurl.handleSlackLinkShared({
      teamId: wsA.slackTeamId,
      channelId: 'C-BOUND-A',
      messageTs: '1766944800.000400',
      slackUserId: wsB.slackUserId,
      urls: [url],
      client,
      allowedHosts: [WEB_HOST],
      database: db,
      nowMs: NOW_MS,
    });

    expect(res.publicUrls).toEqual([]);
    expect(res.privateUrls).toEqual([url]);
    expect(JSON.stringify(client.calls)).not.toContain('ORG-B-RESTRICTED');
  });
});
