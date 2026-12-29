/**
 * `@docket/api` — Slack link unfurling tests (URL parsing, public cards, privacy fallbacks).
 */
import { MockSlackClient } from '@docket/integrations';
import { eq } from 'drizzle-orm';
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

describe('handleSlackLinkShared parsing and fallbacks', () => {
  it('parses all supported URL forms and filters malformed, credentialed, or disallowed URLs', () => {
    const valid = [
      `${ORIGIN}/orgs/org_1/tasks/t_1`,
      `${ORIGIN}/orgs/org_1/tasks/t_1`, // duplicate
      `${ORIGIN}/orgs/org_1/projects/p_1/milestones/m_1`,
      `${ORIGIN}/orgs/org_1/library/deliverable/d_1`,
      `${ORIGIN}/orgs/org_1/library/deliverables/d_2`,
      `${ORIGIN}/orgs/org_1/views?viewId=v_1`,
      `${ORIGIN}/orgs/org_1/views?view=v_2`,
    ];
    const invalid = [
      'not-a-url',
      `ftp://${WEB_HOST}/orgs/org_1/tasks/t_1`,
      `https://user:pass@${WEB_HOST}/orgs/org_1/tasks/t_1`,
      'https://other.example/orgs/org_1/tasks/t_1',
      `${ORIGIN}/settings/profile`,
      `${ORIGIN}/orgs/org_1/unknown/x_1`,
      `${ORIGIN}/orgs/org_1/projects/p_1/other/m_1`,
      `${ORIGIN}/orgs/org_1/library/other/d_1`,
      `${ORIGIN}/orgs/org_1/views`,
      `${ORIGIN}/orgs/org_1/tasks/${'a'.repeat(130)}`,
    ];
    const parsed = unfurl.parseDocketUrls([...valid, ...invalid], [WEB_HOST]);
    expect(parsed.map((item) => [item.kind, item.id])).toEqual([
      ['task', 't_1'],
      ['milestone', 'm_1'],
      ['deliverable', 'd_1'],
      ['deliverable', 'd_2'],
      ['view', 'v_1'],
      ['view', 'v_2'],
    ]);
    // Also exercise default allowedHosts derivation from webAppOrigin().
    expect(unfurl.parseDocketUrls(['https://example.invalid/orgs/o1/tasks/t1'])).toEqual([]);
  });

  it('handles ignored-only events, missing/archived records, and optional field fallbacks', async () => {
    const ws = await seedSlackWorkspace();
    // Add a second connected integration on the same teamId to exercise deduplication in loadUnfurlContext.
    await db.insert(schema.integration).values({
      organizationId: ws.orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: 'connected',
      createdBy: ws.humanActorId,
      connection: { externalWorkspaceId: ws.slackTeamId },
    });

    const ignoredClient = new MockSlackClient();
    expect(
      await unfurl.handleSlackLinkShared({
        teamId: ws.slackTeamId,
        channelId: 'C-IGN',
        messageTs: '1766944800.000500',
        slackUserId: ws.slackUserId,
        urls: ['https://external.example/page'],
        client: ignoredClient,
        allowedHosts: [WEB_HOST],
        database: db,
        nowMs: NOW_MS,
      }),
    ).toEqual({
      publicUrls: [],
      privateUrls: [],
      ignoredUrls: ['https://external.example/page'],
    });

    const minimalTask = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      title: 'Minimal task',
      state: 'todo',
      visibility: 'public',
    });
    const privateTask = await seedTask(db, schema, ws.statusId, {
      organizationId: ws.orgId,
      teamId: ws.teamId,
      title: 'Secret task parent',
      state: 'todo',
      visibility: 'private',
    });
    const publicTaskDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'task',
          subjectId: minimalTask.id,
          kind: 'url',
          title: 'Task Deliverable',
          url: 'https://docs.example/task-dlv',
        })
        .returning(),
    );
    const privateTaskDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'task',
          subjectId: privateTask.id,
          kind: 'url',
          title: 'Private Task Deliverable',
          url: 'https://docs.example/priv-dlv',
        })
        .returning(),
    );
    const privateProg = one(
      await db
        .insert(schema.program)
        .values({
          organizationId: ws.orgId,
          name: 'Private Program',
          statusId: ws.programStatusId,
          status: ws.programStatusKey,
          visibility: 'private',
        })
        .returning(),
    );
    const publicProg = one(
      await db
        .insert(schema.program)
        .values({
          organizationId: ws.orgId,
          name: 'Public Program',
          statusId: ws.programStatusId,
          status: ws.programStatusKey,
          visibility: 'public',
        })
        .returning(),
    );
    const publicProgDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'program',
          subjectId: publicProg.id,
          kind: 'url',
          title: 'Program Deliverable',
          url: 'https://docs.example/prog-dlv',
        })
        .returning(),
    );
    const privateProgDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'program',
          subjectId: privateProg.id,
          kind: 'url',
          title: 'Private Program Deliverable',
          url: 'https://docs.example/priv-prog-dlv',
        })
        .returning(),
    );
    const draftDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'draft',
          subjectId: 'draft_1',
          kind: 'url',
          title: 'Draft Deliverable',
          url: 'https://docs.example/draft',
          draftOwnerActorId: ws.humanActorId,
          draftOwnerPerformerKind: 'human',
          draftExpiresAt: new Date(NOW_MS + 60 * 60_000),
        })
        .returning(),
    );
    const unknownParentDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'initiative',
          subjectId: 'init_unknown',
          kind: 'url',
          title: 'Orphan Deliverable',
          url: 'https://docs.example/orphan',
        })
        .returning(),
    );
    const privateProj = one(
      await db
        .insert(schema.project)
        .values({
          organizationId: ws.orgId,
          teamId: ws.teamId,
          name: 'Private Proj',
          statusId: ws.projectStatusId,
          status: ws.projectStatusKey,
          visibility: 'private',
        })
        .returning(),
    );
    const privateProjDlv = one(
      await db
        .insert(schema.attachment)
        .values({
          organizationId: ws.orgId,
          subjectType: 'project',
          subjectId: privateProj.id,
          kind: 'url',
          title: 'Private Proj Dlv',
          url: 'https://docs.example/priv-proj',
        })
        .returning(),
    );
    const privateMs = one(
      await db
        .insert(schema.milestone)
        .values({
          organizationId: ws.orgId,
          projectId: privateProj.id,
          name: 'Private MS',
        })
        .returning(),
    );
    const unnamedCycle = one(
      await db
        .insert(schema.cycle)
        .values({
          organizationId: ws.orgId,
          teamId: ws.teamId,
          number: 99,
          name: null,
          startsAt: new Date('2027-01-01T00:00:00.000Z'),
          endsAt: new Date('2027-01-14T00:00:00.000Z'),
        })
        .returning(),
    );

    const publicExpect = [
      `${ORIGIN}/orgs/${ws.orgId}/tasks/${minimalTask.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${publicTaskDlv.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/programs/${publicProg.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${publicProgDlv.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/cycles/${unnamedCycle.id}`,
    ];
    const privateExpect = [
      `${ORIGIN}/orgs/${ws.orgId}/projects/${privateProj.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/programs/${privateProg.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/cycles/cyc_missing`,
      `${ORIGIN}/orgs/${ws.orgId}/initiatives/init_missing`,
      `${ORIGIN}/orgs/${ws.orgId}/milestones/${privateMs.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/dlv_missing`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${draftDlv.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${privateTaskDlv.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${privateProgDlv.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${privateProjDlv.id}`,
      `${ORIGIN}/orgs/${ws.orgId}/deliverables/${unknownParentDlv.id}`,
      `${ORIGIN}/orgs/org_unlinked/tasks/task_missing`,
    ];

    const client = new MockSlackClient();
    const res = await unfurl.handleSlackLinkShared({
      teamId: ws.slackTeamId,
      channelId: 'C-ALL',
      messageTs: '1766944800.000600',
      slackUserId: ws.slackUserId,
      urls: [...publicExpect, ...privateExpect],
      client,
      allowedHosts: [WEB_HOST],
      recordActivityLinks: true,
      database: db,
      nowMs: NOW_MS,
    });
    expect(res.publicUrls).toEqual(publicExpect);
    expect(res.privateUrls).toEqual(privateExpect);
  });
});
