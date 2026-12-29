/**
 * `@docket/api` — durable Slack and Discord linked discussions in Task Activity.
 */
import { assertDefined } from '@docket/test-utils';
import type { TaskActivityOut } from '@docket/connections/activity-contract';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';

import type tasksRouter from '../../../src/routes/tasks';
import type * as ActivityLinksModule from '../../../src/services/slack/activity-links';
import {
  appWithActor,
  getDb,
  one,
  seedTask,
  seedTaskAccessOrg,
} from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let tasks!: typeof tasksRouter;
let activityLinks!: typeof ActivityLinksModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  tasks = (await import('../../../src/routes/tasks')).default;
  activityLinks = await import('../../../src/services/slack/activity-links');
});

describe('activity-links service', () => {
  it('matches only durable entity associations and ignores title-only pending or unmatched rows', async () => {
    const org = await seedTaskAccessOrg(db, schema);
    const taskRow = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Booth manifest',
      state: 'todo',
    });

    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: org.orgId,
        entityId: taskRow.id,
        source: 'slack',
        workspaceOrGuildId: 'T-1',
        channelId: 'C-EVENTS',
        channelName: 'events',
        externalMessageId: '1766944800.000100',
        permalink: 'https://slack.example/archives/C-EVENTS/p1766944800000100',
        authorExternalId: 'U-EXT-1',
        authorDisplayName: 'Priya Slack',
        text: 'Mentioned Booth manifest <!channel> for review',
        occurredAt: new Date('2026-12-28T10:00:00.000Z'),
      },
      db,
    );

    // Unassociated title-only Slack message must never appear on the task timeline.
    await db.insert(schema.event).values({
      organizationId: org.orgId,
      sourceSystem: 'slack',
      kind: 'mention',
      occurredAt: new Date('2026-12-28T10:05:00.000Z'),
      title: 'Booth manifest mentioned in #random',
      summary: 'Talking about Booth manifest without a durable entity ref',
      entityAssociation: 'pending',
      docketEntityId: null,
      dedupeKey: 'pending-title-only-1',
      detail: {
        schema: 'slack.message',
        channelId: 'C-RANDOM',
        threadTs: null,
        text: 'Talking about Booth manifest',
        channelType: null,
      },
    });

    const rows = await activityLinks.readTaskRelatedDiscussions({
      orgId: org.orgId,
      taskId: taskRow.id,
      canViewTask: true,
      limit: 10,
      database: db,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.relation).toBe('related_discussion');
    expect(rows[0]?.source).toBe('slack');
    expect(rows[0]?.channelName).toBe('events');
    expect(rows[0]?.authorKind).toBe('source_person');
    expect(rows[0]?.authorName).toBe('Priya Slack');
    expect(rows[0]?.docketActorId).toBeNull();
    expect(rows[0]?.excerpt).toContain('[channel]');
    expect(rows[0]?.excerpt).not.toContain('<!channel>');
  });

  it('deduplicates retries on write and collapses legacy duplicate permalinks on read', async () => {
    const org = await seedTaskAccessOrg(db, schema);
    const taskRow = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Dedup test',
      state: 'todo',
    });

    const input: ActivityLinksModule.RecordLinkedDiscussionInput = {
      organizationId: org.orgId,
      entityId: taskRow.id,
      source: 'discord',
      workspaceOrGuildId: 'G-1',
      channelId: 'CH-1',
      channelName: 'release',
      externalMessageId: 'msg-123',
      permalink: 'https://discord.com/channels/G-1/CH-1/msg-123',
      authorExternalId: 'D-99',
      authorDisplayName: 'Alex Discord',
      text: 'Checked the changelog draft.',
      occurredAt: new Date('2026-12-28T11:00:00.000Z'),
    };
    const first = await activityLinks.recordLinkedDiscussion(input, db);
    const retry = await activityLinks.recordLinkedDiscussion(input, db);
    expect(first.inserted).toBe(true);
    expect(retry.inserted).toBe(false);

    // Simulate a legacy row with a different dedupeKey but identical permalink.
    await db.insert(schema.event).values({
      organizationId: org.orgId,
      sourceSystem: 'discord',
      kind: 'mention',
      occurredAt: new Date('2026-12-28T11:00:00.000Z'),
      title: 'Related discussion in Discord #release',
      summary: 'Checked the changelog draft.',
      permalink: 'https://discord.com/channels/G-1/CH-1/msg-123',
      entityAssociation: 'matched',
      docketEntityId: taskRow.id,
      dedupeKey: 'legacy-duplicate-key',
      detail: {
        schema: 'discord.message',
        channelId: 'CH-1',
        guildId: 'G-1',
        text: 'Checked the changelog draft.',
      },
    });

    const rows = await activityLinks.readTaskRelatedDiscussions({
      orgId: org.orgId,
      taskId: taskRow.id,
      canViewTask: true,
      limit: 10,
      database: db,
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]?.source).toBe('discord');
  });

  it('enforces source and channel permissions strictly before pagination with zero gaps or leaks', async () => {
    const orgA = await seedTaskAccessOrg(db, schema);
    const orgB = await seedTaskAccessOrg(db, schema);
    const taskRow = await seedTask(db, schema, orgA.statusId, {
      organizationId: orgA.orgId,
      teamId: orgA.teamId,
      title: 'Visibility task',
      state: 'todo',
    });

    const foreignIntg = one(
      await db
        .insert(schema.integration)
        .values({
          organizationId: orgB.orgId,
          provider: 'slack',
          pattern: 'connector',
          roles: ['signal'],
          status: 'connected',
          createdBy: orgB.humanActorId,
        })
        .returning({ id: schema.integration.id }),
    );
    await db.insert(schema.slackChannelBinding).values({
      organizationId: orgB.orgId,
      integrationId: foreignIntg.id,
      teamId: 'T-FOREIGN',
      channelId: 'C-ORG-B',
      channelName: 'secret-b',
      targetKind: 'team',
      targetId: orgB.teamId,
    });

    // Interleave restricted and allowed messages to prove pagination has no gaps.
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: orgA.orgId,
        entityId: taskRow.id,
        source: 'slack',
        channelId: 'C-PRIVATE',
        channelName: 'exec-private',
        externalMessageId: '1',
        authorExternalId: 'U-1',
        text: 'SECRET-EXCERPT-1',
        occurredAt: new Date('2026-12-28T09:00:00.000Z'),
      },
      db,
    );
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: orgA.orgId,
        entityId: taskRow.id,
        source: 'slack',
        channelId: 'C-ORG-B',
        channelName: 'secret-b',
        externalMessageId: '2',
        authorExternalId: 'U-2',
        text: 'FOREIGN-BOUND-SECRET',
        occurredAt: new Date('2026-12-28T09:01:00.000Z'),
      },
      db,
    );
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: orgA.orgId,
        entityId: taskRow.id,
        source: 'slack',
        integrationId: foreignIntg.id,
        channelId: 'C-OK',
        channelName: 'general',
        externalMessageId: '3',
        authorExternalId: 'U-3',
        text: 'CROSS-ORG-INTG-SECRET',
        occurredAt: new Date('2026-12-28T09:02:00.000Z'),
      },
      db,
    );
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: orgA.orgId,
        entityId: taskRow.id,
        source: 'slack',
        channelId: 'C-PUBLIC',
        channelName: 'general',
        externalMessageId: '4',
        authorExternalId: 'U-4',
        text: 'VISIBLE-ONE',
        occurredAt: new Date('2026-12-28T09:03:00.000Z'),
      },
      db,
    );
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: orgA.orgId,
        entityId: taskRow.id,
        source: 'discord',
        channelId: 'D-PUBLIC',
        channelName: 'community',
        externalMessageId: '5',
        authorExternalId: 'D-5',
        text: 'VISIBLE-TWO',
        occurredAt: new Date('2026-12-28T09:04:00.000Z'),
      },
      db,
    );

    const hidden = await activityLinks.readTaskRelatedDiscussions({
      orgId: orgA.orgId,
      taskId: taskRow.id,
      canViewTask: false,
      limit: 10,
      database: db,
    });
    expect(hidden).toEqual([]);

    const visible = await activityLinks.readTaskRelatedDiscussions({
      orgId: orgA.orgId,
      taskId: taskRow.id,
      canViewTask: true,
      limit: 2,
      canViewSource: (candidate) => candidate.channelId !== 'C-PRIVATE',
      database: db,
    });
    expect(visible.map((row) => row.excerpt)).toEqual(['VISIBLE-ONE', 'VISIBLE-TWO']);
  });

  it('projects Slack and Discord discussions chronologically alongside native comments and sessions', async () => {
    const org = await seedTaskAccessOrg(db, schema);
    const app = appWithActor(tasks, org.orgId, ['view', 'contribute'], org.humanActorId);
    const taskRow = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Chronology task',
      state: 'todo',
      createdAt: new Date('2026-12-28T08:00:00.000Z'),
    });

    await db.insert(schema.comment).values({
      organizationId: org.orgId,
      authorId: org.humanActorId,
      subjectType: 'task',
      subjectId: taskRow.id,
      body: 'Native comment first.',
      createdBy: org.humanActorId,
      createdAt: new Date('2026-12-28T09:00:00.000Z'),
    });
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: org.orgId,
        entityId: taskRow.id,
        source: 'slack',
        channelId: 'C-ENG',
        channelName: 'engineering',
        externalMessageId: '100',
        permalink: 'https://slack.example/archives/C-ENG/p100',
        authorExternalId: 'U-EXT',
        authorDisplayName: 'Sam External',
        text: 'Discussing edge cases in Slack.',
        occurredAt: new Date('2026-12-28T09:30:00.000Z'),
      },
      db,
    );
    await activityLinks.recordLinkedDiscussion(
      {
        organizationId: org.orgId,
        entityId: taskRow.id,
        source: 'discord',
        channelId: 'D-OPS',
        channelName: 'ops',
        externalMessageId: '200',
        permalink: 'javascript:alert(1)',
        authorExternalId: 'D-EXT',
        authorDocketActorId: org.humanActorId,
        text: 'Cross-referenced in Discord.',
        occurredAt: new Date('2026-12-28T10:00:00.000Z'),
      },
      db,
    );

    const res = await app.request(`/${taskRow.id}/activity`, { method: 'GET' });
    expect(res.status).toBe(200);
    const { items } = (await res.json()) as { items: TaskActivityOut[] };

    expect(items.map((item) => item.type)).toEqual([
      'created',
      'comment',
      'related_discussion',
      'related_discussion',
    ]);

    const slackRow = assertDefined(items[2]);
    expect(slackRow.session).toBeNull();
    expect(slackRow.origin).toBeNull();
    expect(slackRow.actorId).toBeNull();
    expect(slackRow.relatedDiscussion).toEqual({
      kind: 'related_discussion',
      source: 'slack',
      channelId: 'C-ENG',
      channelName: 'engineering',
      authorName: 'Sam External',
      authorKind: 'source_person',
      permalink: 'https://slack.example/archives/C-ENG/p100',
      excerpt: 'Discussing edge cases in Slack.',
    });

    const discordRow = assertDefined(items[3]);
    expect(discordRow.relatedDiscussion?.source).toBe('discord');
    expect(discordRow.relatedDiscussion?.authorKind).toBe('human');
    expect(discordRow.relatedDiscussion?.permalink).toBeNull();
  });
});
