import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import type { SlackCommandPayload } from '../../../src/lib/slack-app';
import { appProvenance, runWithProvenance } from '../../../src/lib/provenance/context';
import * as taskLanding from '../../../src/lib/task-landing';
import { handleDocketCommand, parseDocketCommand } from '../../../src/services/slack/commands';
import { createTimeRecord } from '../../../src/time/commands/create';
import { getDb, one, seedBaseOrg, seedUserWithHub } from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

async function seedCommandCaller(suffix: string): Promise<{
  readonly orgId: string;
  readonly teamDbId: string;
  readonly statusId: string;
  readonly teamId: string;
  readonly userId: string;
  readonly slackUserId: string;
}> {
  const base = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, `CmdUser-${suffix}`);
  const role = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: base.orgId,
        key: `member_${suffix}`,
        name: 'Member',
        capabilities: ['contribute', 'assign'],
        baseCapability: 'manage',
      })
      .returning({ id: schema.role.id }),
  );
  await db
    .update(schema.actor)
    .set({ userId, roleId: role.id })
    .where(eq(schema.actor.id, base.humanActorId));
  await db.insert(schema.grant).values({
    organizationId: base.orgId,
    subjectKind: 'actor',
    subjectId: base.humanActorId,
    resourceKind: 'organization',
    resourceId: base.orgId,
    capabilities: ['manage', 'assign', 'contribute', 'view'],
    effect: 'allow',
    cascades: true,
  });

  const teamId = `T-CMD-${suffix}`;
  const slackUserId = `U-CMD-${suffix}`;

  await db.insert(schema.integration).values({
    organizationId: base.orgId,
    provider: 'slack',
    pattern: 'connector',
    roles: ['signal'],
    status: 'connected',
    createdBy: base.humanActorId,
    connection: {
      externalWorkspaceId: teamId,
      account: `Cmd Workspace ${suffix}`,
      credentialsRef: `account:slack:bot:${teamId}`,
    },
  });
  await db.insert(schema.account).values({
    accountId: slackUserId,
    providerId: 'slack',
    userId,
    accessToken: 'sealed-token',
    scope: 'users.profile:write',
  });

  return {
    orgId: base.orgId,
    teamDbId: base.teamId,
    statusId: base.statusId('task', 'todo'),
    teamId,
    userId,
    slackUserId,
  };
}

function cmd(
  teamId: string,
  userId: string,
  text: string,
  channelId = 'C-SHARED-1',
): SlackCommandPayload {
  return {
    command: '/docket',
    text,
    teamId,
    channelId,
    userId,
    triggerId: 'trg-1',
    responseUrl: 'https://hooks.slack.test/response',
  };
}

describe('parseDocketCommand', () => {
  it('parses all 6 subcommands, help, invalid focus duration, and unknown tokens', () => {
    expect(parseDocketCommand('capture Ship release notes')).toEqual({
      subcommand: 'capture',
      title: 'Ship release notes',
    });
    expect(parseDocketCommand('now')).toEqual({ subcommand: 'now' });
    expect(parseDocketCommand('focus')).toEqual({ subcommand: 'focus', minutes: 25 });
    expect(parseDocketCommand('focus 45')).toEqual({ subcommand: 'focus', minutes: 45 });
    expect(parseDocketCommand('focus 2')).toEqual({ subcommand: 'invalid_focus' });
    expect(parseDocketCommand('focus abc')).toEqual({ subcommand: 'invalid_focus' });
    expect(parseDocketCommand('pause')).toEqual({ subcommand: 'pause' });
    expect(parseDocketCommand('done')).toEqual({ subcommand: 'done' });
    expect(parseDocketCommand('link')).toEqual({ subcommand: 'link' });
    expect(parseDocketCommand('help')).toEqual({ subcommand: 'help' });
    expect(parseDocketCommand('')).toEqual({ subcommand: 'help' });
    expect(parseDocketCommand('bogus')).toEqual({ subcommand: 'unknown', token: 'bogus' });
  });
});

describe('handleDocketCommand', () => {
  it('returns ephemeral guidance for unlinked users and supports /docket link + help', async () => {
    const ws = await seedCommandCaller('unlinked');
    const origin = 'https://app.docket.test';

    const unlinkedNow = await handleDocketCommand(
      cmd(ws.teamId, 'U-NOT-LINKED', 'now', 'C-PUBLIC'),
      { webOrigin: origin },
    );
    expect(unlinkedNow.responseType).toBe('ephemeral');
    expect(unlinkedNow.text).toContain(`${origin}/settings/connections`);

    const unlinkedLink = await handleDocketCommand(
      cmd(ws.teamId, 'U-NOT-LINKED', 'link', 'C-PUBLIC'),
      { webOrigin: origin },
    );
    expect(unlinkedLink.responseType).toBe('ephemeral');
    expect(unlinkedLink.text).toContain('not linked');

    const linkedLink = await handleDocketCommand(
      cmd(ws.teamId, ws.slackUserId, 'link', 'C-PUBLIC'),
      { webOrigin: origin },
    );
    expect(linkedLink.responseType).toBe('ephemeral');
    expect(linkedLink.text).toContain('linked to Docket');

    const help = await handleDocketCommand(cmd(ws.teamId, 'U-NOT-LINKED', 'help', 'C-PUBLIC'), {
      webOrigin: origin,
    });
    expect(help.responseType).toBe('ephemeral');
    expect(help.text).toContain('/docket capture');
    expect(help.text).toContain('/docket now');
    expect(help.text).toContain('/docket focus');
    expect(help.text).toContain('/docket pause');
    expect(help.text).toContain('/docket done');
    expect(help.text).toContain('/docket link');
  });

  it('captures a task ephemerally in shared channels via /docket capture', async () => {
    const ws = await seedCommandCaller('capture');
    const res = await handleDocketCommand(
      cmd(ws.teamId, ws.slackUserId, 'capture Finalize booth shipping manifest', 'C-PUBLIC-9'),
      { webOrigin: 'https://app.docket.test' },
    );
    expect(res.responseType).toBe('ephemeral');
    expect(res.text).toContain('Finalize booth shipping manifest');

    const created = one(
      await db.select().from(schema.task).where(eq(schema.task.organizationId, ws.orgId)),
    );
    expect(created.title).toBe('Finalize booth shipping manifest');
  });

  it('runs the ephemeral focus lifecycle: now -> focus -> now -> pause -> done', async () => {
    const ws = await seedCommandCaller('focus');
    const now = new Date('2026-12-29T16:00:00.000Z');
    const opts = { now, webOrigin: 'https://app.docket.test' };

    const idleNow = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'now', 'C-PUB'), opts);
    expect(idleNow.responseType).toBe('ephemeral');
    expect(idleNow.text).toContain('No timer running');

    const started = await handleDocketCommand(
      cmd(ws.teamId, ws.slackUserId, 'focus 30', 'C-PUB'),
      opts,
    );
    expect(started.responseType).toBe('ephemeral');
    expect(started.text).toContain('Focus started for 30m');

    const activeNow = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'now', 'C-PUB'), {
      now: new Date(now.getTime() + 5 * 60_000),
      webOrigin: opts.webOrigin,
    });
    expect(activeNow.responseType).toBe('ephemeral');
    expect(activeNow.text).toContain('Focusing now:');

    const paused = await handleDocketCommand(
      cmd(ws.teamId, ws.slackUserId, 'pause', 'C-PUB'),
      opts,
    );
    expect(paused.responseType).toBe('ephemeral');
    expect(paused.text).toContain('Paused');

    const doneAfterPause = await handleDocketCommand(
      cmd(ws.teamId, ws.slackUserId, 'done', 'C-PUB'),
      opts,
    );
    expect(doneAfterPause.responseType).toBe('ephemeral');
    expect(doneAfterPause.text).toContain('No active timer');

    // Start again and stop directly with /docket done
    await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'focus 15', 'C-PUB'), opts);
    const done = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'done', 'C-PUB'), opts);
    expect(done.responseType).toBe('ephemeral');
    expect(done.text).toContain('Stopped');
  });

  it('handles invalid focus, unknown commands, empty capture, missing landing, and caught errors', async () => {
    const ws = await seedCommandCaller('edges');

    expect(parseDocketCommand('focus 241')).toEqual({ subcommand: 'invalid_focus' });

    const invalidFocus = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'focus 999'));
    expect(invalidFocus.responseType).toBe('ephemeral');
    expect(invalidFocus.text).toContain('between 5 and 240 minutes');

    const unknown = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, '<!channel>'));
    expect(unknown.responseType).toBe('ephemeral');
    expect(unknown.text).toContain('Unknown command');
    expect(unknown.text).not.toContain('<!channel>');

    const emptyCapture = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'capture   '));
    expect(emptyCapture.text).toContain('Provide a task title');

    const pauseIdle = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'pause'));
    expect(pauseIdle.text).toContain('No active timer');

    const spyNull = vi.spyOn(taskLanding, 'resolveLandingTarget').mockResolvedValueOnce(null);
    const noTeam = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'capture Needs team'));
    expect(noTeam.text).toContain('No active team is available');
    spyNull.mockRestore();

    const spyErr = vi
      .spyOn(taskLanding, 'resolveLandingTarget')
      .mockRejectedValueOnce(new Error('boom'));
    const failed = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'capture Will fail'));
    expect(failed.text).toContain('Could not complete that command right now');
    spyErr.mockRestore();
  });

  it('uses planned task for /docket now and /docket focus, refuses double focus, and stops task timers', async () => {
    const ws = await seedCommandCaller('planned');
    const now = new Date();
    const todayDate = now.toISOString().slice(0, 10);

    const plannedTask = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: ws.orgId,
          teamId: ws.teamDbId,
          statusId: ws.statusId,
          state: 'todo',
          title: 'Planned Focus Task',
          source: 'native',
        })
        .returning({ id: schema.task.id }),
    );
    const [hubRow] = await db
      .select({ id: schema.hub.id })
      .from(schema.hub)
      .where(eq(schema.hub.userId, ws.userId))
      .limit(1);
    if (!hubRow) throw new Error('Expected hub row');
    await db.insert(schema.dailyPlanItem).values({
      hubId: hubRow.id,
      refOrganizationId: ws.orgId,
      refTaskId: plannedTask.id,
      date: todayDate,
      sort: 0,
      timeboxStartsAt: now,
      timeboxEndsAt: new Date(now.getTime() + 60 * 60_000),
    });

    const nextNow = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'now'), {
      now,
      webOrigin: 'https://app.docket.test',
    });
    expect(nextNow.text).toContain('Next up: *Planned Focus Task*');

    const focusRes = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'focus'), {
      now,
      webOrigin: 'https://app.docket.test',
    });
    expect(focusRes.text).toContain('Planned Focus Task');

    const doubleFocus = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'focus'), {
      now,
      webOrigin: 'https://app.docket.test',
    });
    expect(doubleFocus.text).toContain('Already focusing on');

    const doneTask = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'done'), { now });
    expect(doneTask.text).toContain('Stopped *Planned Focus Task*');

    await runWithProvenance(appProvenance('capture'), () =>
      createTimeRecord(ws.userId, {
        startNow: true,
        context: { organizationId: ws.orgId, label: 'Ad hoc', contextualRefs: [] },
      }),
    );
    const doneAdHoc = await handleDocketCommand(cmd(ws.teamId, ws.slackUserId, 'done'), { now });
    expect(doneAdHoc.text).toContain('Stopped *Ad hoc*');
  });
});
