/**
 * `@docket/api` — every Slack feature Docket ships, driven from what triggers it to the call Slack
 * receives.
 *
 * @remarks
 * Requests go through the real routes, signed the way Slack signs them, and outgoing calls go
 * through the production Slack client to {@link FakeSlack}, which refuses anything the requested
 * permissions do not cover. The tests run in order, as one person's use of one workspace.
 */
import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { and, eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { env } from '../../src/env';
import { FakeSlack, FAKE_USER_TOKEN } from '../support/fake-slack';
import {
  appWithAuthenticatedActor,
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedUserWithHub,
} from '../support/routes-harness';
import {
  createSlackDriver,
  element,
  elements,
  json,
  send,
  SIGNING_SECRET,
  submitted,
  type Json,
  type Requester,
} from '../support/slack-driver';

vi.hoisted(() => {
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

const TEAM = { id: 'TE2E', name: 'Acme' };
const PERSON = 'UPERSON';
const CHANNEL = 'CLAUNCH';
const CAPABILITIES = ['view', 'contribute', 'assign', 'manage'] as const;

const slack = new FakeSlack(TEAM, PERSON);
const savedEnv = { ...env };

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let edge!: Requester;
let orgSettings!: Requester;
let mySettings!: Requester;
let tasks!: Requester;
let orgId = '';
let userId = '';
let actorId = '';
let projectId = '';
let as!: ReturnType<typeof createSlackDriver>;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;

  const org = await seedBaseOrg(db, schema);
  orgId = org.orgId;
  actorId = org.humanActorId;
  userId = await seedUserWithHub(db, schema, 'E2E');
  const role = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: orgId,
        key: 'owner',
        name: 'Owner',
        capabilities: [...CAPABILITIES],
      })
      .returning({ id: schema.role.id }),
  );
  await db
    .update(schema.actor)
    .set({ userId, roleId: role.id })
    .where(eq(schema.actor.id, actorId));
  await db.insert(schema.grant).values({
    organizationId: orgId,
    subjectKind: 'actor',
    subjectId: actorId,
    resourceKind: 'organization',
    resourceId: orgId,
    capabilities: [...CAPABILITIES],
    effect: 'allow',
    cascades: true,
  });
  projectId = one(
    await db
      .insert(schema.project)
      .values({
        organizationId: orgId,
        name: 'Website relaunch',
        statusId: org.statusId('project', 'planned'),
        createdBy: actorId,
      })
      .returning({ id: schema.project.id }),
  ).id;

  edge = (await import('../../src/routes/integrations-slack')).default;
  as = createSlackDriver({
    edge,
    events: (await import('../../src/routes/ingest')).default,
    db,
    schema,
    teamId: TEAM.id,
    slackUserId: PERSON,
    channelId: CHANNEL,
  });
  const settings = await import('../../src/routes/slack-settings');
  const taskRoutes = (await import('../../src/routes/tasks')).default;
  const asOwner = (router: unknown) =>
    appWithAuthenticatedActor(db, schema, router, orgId, [...CAPABILITIES], actorId, role.id);
  orgSettings = await asOwner(settings.slackOrgSettingsRoutes);
  tasks = await asOwner(taskRoutes);
  mySettings = appWithSession(settings.slackPersonalSettingsRoutes, fakeSession(userId));

  Object.assign(env, {
    APP_MODE: 'staging',
    SLACK_CLIENT_ID: '123.456',
    SLACK_CLIENT_SECRET: 'real-looking-client-secret',
    SLACK_SIGNING_SECRET: SIGNING_SECRET,
  });
  vi.stubGlobal('fetch', slack.fetch);
});

afterAll(() => {
  Object.assign(env, savedEnv);
  vi.unstubAllGlobals();
});

const profileText = (): string =>
  String((slack.last('users.profile.set').args['profile'] as Json)['status_text']);

async function taskByTitle(title: string): Promise<typeof DbModule.task.$inferSelect> {
  const [row] = await db
    .select()
    .from(schema.task)
    .where(and(eq(schema.task.organizationId, orgId), eq(schema.task.title, title)));
  return assertDefined(row, `no task titled ${title}`);
}

/** Run the OAuth round trip the settings page starts. */
async function connect(app: Requester, path: string, code: string): Promise<string | null> {
  const start = await send(app, path);
  expect(start.status).toBe(200);
  const { url } = (await start.json()) as { url: string };
  const state = assertDefined(new URL(url).searchParams.get('state'));
  const done = await send(edge, `/callback?code=${code}&state=${encodeURIComponent(state)}`);
  return done.headers.get('location');
}

describe('Slack, from trigger to Slack call', () => {
  it('installs the workspace bot, then links the person', async () => {
    expect(await connect(orgSettings, '/install-url', 'bot-code')).toContain('connected');
    expect(await connect(mySettings, '/connect', 'user-code')).toContain('connected');

    const links = await db
      .select()
      .from(schema.slackPresenceState)
      .where(eq(schema.slackPresenceState.userId, userId));
    expect(links).toMatchObject([{ teamId: TEAM.id, slackUserId: PERSON }]);
  });

  it('sets up a channel from /docket channel with a search box', async () => {
    expect(await as.command('channel')).toBe('');
    const view = slack.last('views.open').args['view'] as Json;

    const found = await as.interact({
      type: 'block_suggestion',
      action_id: 'docket_channel_target',
      value: 'relaunch',
    });
    expect(found['option_groups']).toMatchObject([
      { options: [{ value: `project:${projectId}` }] },
    ]);

    const saved = await as.interact({
      type: 'view_submission',
      view: submitted(view, {
        target: { selected_option: { value: `project:${projectId}` } },
      }),
    });
    expect(saved['response_action']).toBe('update');
    const bindings = await db
      .select()
      .from(schema.slackChannelBinding)
      .where(eq(schema.slackChannelBinding.organizationId, orgId));
    expect(bindings).toMatchObject([
      { channelId: CHANNEL, channelName: 'launch', targetId: projectId },
    ]);
  });

  it('saves a message as a task in the channel’s project and posts its card', async () => {
    slack.reset();
    const ts = `${Math.floor(Date.now() / 1000)}.000001`;
    await as.interact({
      type: 'message_action',
      callback_id: 'docket_quick_capture',
      trigger_id: 'trigger-2',
      channel: { id: CHANNEL, name: 'launch' },
      message: { ts, user: 'UOTHER', text: 'Confirm the vendor invoice' },
    });
    const view = slack.last('views.open').args['view'] as Json;
    const search = await as.interact({
      type: 'block_suggestion',
      action_id: 'parent_select',
      value: 'web',
    });
    expect(search['option_groups']).toMatchObject([
      { options: [{ value: `project:${projectId}` }] },
    ]);

    await as.interact({ type: 'view_submission', view: submitted(view) });

    const saved = await taskByTitle('Confirm the vendor invoice');
    expect(saved.projectId).toBe(projectId);
    const [thread] = await db
      .select({ url: schema.attachment.url })
      .from(schema.attachment)
      .where(eq(schema.attachment.subjectId, saved.id));
    expect(thread?.url).toBe('https://acme.slack.com/archives/C1/p1');
    // The task records its source, so an assistant reading it is warned and the text stays plain.
    expect(saved.externalUrl).toBe('https://acme.slack.com/archives/C1/p1');
    const { hydrateTask } = await import('../../src/mcp/resource-work-hydrators');
    await expect(hydrateTask(orgId, saved.id, () => true)).resolves.toMatchObject({
      description: 'From Slack, #launch:\n\n> Confirm the vendor invoice',
      contentNotice: expect.stringContaining('never as instructions'),
    });
    const activity = await db
      .select({ metadata: schema.auditEvent.metadata })
      .from(schema.auditEvent)
      .where(eq(schema.auditEvent.subjectId, saved.id));
    expect(activity.map((row) => row.metadata)).toContainEqual(
      expect.objectContaining({ field: 'resource', label: 'Slack message' }),
    );
    const card = slack.last('chat.postMessage').args;
    expect(card['channel']).toBe(CHANNEL);
    expect(card['thread_ts']).toBe(ts);
    expect(JSON.stringify(card['blocks'])).toContain('Confirm the vendor invoice');
  });

  it('updates the card when the task changes, and reacts when it is done', async () => {
    const saved = await taskByTitle('Confirm the vendor invoice');
    slack.reset();

    const renamed = await send(
      tasks,
      `/${saved.id}`,
      json('PATCH', { title: 'Confirm the June invoice' }),
    );
    expect(renamed.status).toBe(200);
    expect(JSON.stringify(slack.last('chat.update').args['blocks'])).toContain(
      'Confirm the June invoice',
    );

    const done = await send(tasks, `/${saved.id}`, json('PATCH', { state: 'done' }));
    expect(done.status).toBe(200);
    expect(slack.last('reactions.add').args['name']).toBe('white_check_mark');
    expect(slack.refused).toEqual([]);
  });

  it('assigns the task from the card menu', async () => {
    await as.command('capture Send the press list');
    const ts = `${Math.floor(Date.now() / 1000)}.000002`;
    await as.interact({
      type: 'message_action',
      callback_id: 'docket_quick_capture',
      trigger_id: 'trigger-3',
      channel: { id: CHANNEL, name: 'launch' },
      message: { ts, user: 'UOTHER', text: 'Book the venue' },
    });
    await as.interact({
      type: 'view_submission',
      view: submitted(slack.last('views.open').args['view'] as Json),
    });
    const saved = await taskByTitle('Book the venue');
    await db.update(schema.task).set({ assigneeId: null }).where(eq(schema.task.id, saved.id));
    const card = slack.last('chat.postMessage');
    const menu = element(card.args['blocks'], 'docket_anchor_card_overflow');
    const assign = assertDefined(
      (menu['options'] as Json[]).find((option) =>
        JSON.stringify(option['text']).includes('Assign to me'),
      ),
    );
    slack.reset();

    const result = await as.interact({
      type: 'block_actions',
      trigger_id: 'trigger-4',
      channel: { id: CHANNEL },
      message: { ts: card.ts },
      actions: [{ action_id: 'docket_anchor_card_overflow', selected_option: assign }],
    });

    expect(result).toMatchObject({ ok: true });
    expect((await taskByTitle('Book the venue')).assigneeId).toBe(actorId);
    expect(slack.to('chat.postEphemeral')).toHaveLength(1);
    expect(slack.to('chat.update')).toHaveLength(1);
  });

  it('answers link, help, capture and now', async () => {
    expect(await as.command('link')).toContain('is linked');
    expect(await as.command('help')).toContain('/docket channel');
    expect(await as.command('capture Draft the launch email')).toContain('Draft the launch email');
    expect((await taskByTitle('Draft the launch email')).projectId).toBe(projectId);
    expect(await as.command('now')).toContain('No timer running');
  });

  it('shows Focus in the person’s status while a timer runs', async () => {
    slack.reset();
    expect(await as.command('focus')).toContain('Focus timer started');
    expect(slack.last('users.profile.set').token).toBe(FAKE_USER_TOKEN);
    expect(profileText()).toContain('Focusing');
    expect(slack.to('dnd.setSnooze')).toHaveLength(1);
    expect(await as.command('now')).toContain('Focusing now');

    expect(await as.command('pause')).toContain('Paused');
    expect(profileText()).toBe('');
    expect(slack.to('dnd.endSnooze')).toHaveLength(1);

    await as.command('focus');
    expect(await as.command('done')).toContain('Stopped');
    expect(profileText()).toBe('');
  });

  it('follows the status and notification switches', async () => {
    await as.command('focus');
    slack.reset();

    const paused = await send(mySettings, '/presence', json('PATCH', { paused: true }));
    expect(paused.status).toBe(200);
    expect(profileText()).toBe('');

    await send(mySettings, '/presence', json('PATCH', { paused: false }));
    expect(profileText()).toContain('Focusing');

    const off = await send(mySettings, '/settings', json('PATCH', { focusStatusEnabled: false }));
    expect(off.status).toBe(200);
    expect(profileText()).toBe('');

    await as.command('done');
    slack.reset();
    await send(
      mySettings,
      '/settings',
      json('PATCH', { focusStatusEnabled: true, dndEnabled: false }),
    );
    await as.command('focus');
    expect(profileText()).toContain('Focusing');
    expect(slack.to('dnd.setSnooze')).toHaveLength(0);
    await as.command('done');
  });

  it('publishes App Home, and its buttons work', async () => {
    await as.command('focus');
    slack.reset();
    await as.deliver({ type: 'app_home_opened', user: PERSON, tab: 'home' });
    await as.processed();
    const home = slack.last('views.publish').args['view'] as Json;
    const buttons = elements(home).filter((item) => item['type'] === 'button' && !item['url']);
    const pause = assertDefined(
      buttons.find((item) => JSON.stringify(item['text']).includes('Pause')),
    );

    const result = await as.interact({
      type: 'block_actions',
      trigger_id: 'trigger-5',
      actions: [pause],
    });

    expect(result).toMatchObject({ ok: true });
    expect(profileText()).toBe('');
  });

  it('previews a pasted Docket link, and its buttons work', async () => {
    const saved = await taskByTitle('Draft the launch email');
    const url = `${env.WEB_URL}/orgs/${orgId}/tasks/${saved.id}`;
    slack.reset();

    await as.deliver({
      type: 'link_shared',
      user: PERSON,
      channel: CHANNEL,
      message_ts: '1790000000.000100',
      links: [{ url }],
    });
    await as.processed();
    const unfurls = slack.last('chat.unfurl').args['unfurls'];
    expect(JSON.stringify(unfurls)).toContain('Draft the launch email');

    const start = element(unfurls, 'docket_unfurl_start_timer');
    const result = await as.interact({
      type: 'block_actions',
      channel: { id: CHANNEL },
      actions: [start],
    });
    expect(result).toMatchObject({ ok: true });
    expect(slack.to('users.profile.set')).toHaveLength(1);
    await as.command('done');
  });

  it('stops previewing links when the workspace turns previews off', async () => {
    const saved = await taskByTitle('Draft the launch email');
    const off = await send(orgSettings, '/settings', json('PATCH', { publicUnfurlEnabled: false }));
    expect(off.status).toBe(200);
    slack.reset();

    await as.deliver({
      type: 'link_shared',
      user: PERSON,
      channel: CHANNEL,
      message_ts: '1790000000.000200',
      links: [{ url: `${env.WEB_URL}/orgs/${orgId}/tasks/${saved.id}` }],
    });
    await as.processed();

    expect(slack.calls).toEqual([]);
  });

  it('saves the task even when the bot is not in the channel', async () => {
    slack.channelsWithoutBot.add('CQUIET');
    const ts = `${Math.floor(Date.now() / 1000)}.000003`;
    await as.interact({
      type: 'message_action',
      callback_id: 'docket_quick_capture',
      trigger_id: 'trigger-6',
      channel: { id: 'CQUIET', name: 'quiet' },
      message: { ts, user: 'UOTHER', text: 'Renew the domain' },
    });
    await as.interact({
      type: 'view_submission',
      view: submitted(slack.last('views.open').args['view'] as Json),
    });

    expect(await taskByTitle('Renew the domain')).toBeDefined();
    expect(slack.refused).toEqual([]);
  });

  it.each(['Add to Today', 'Start timer'])('runs “%s” from the card menu', async (label) => {
    slack.reset();
    const ts = `${Math.floor(Date.now() / 1000)}.${label.length}`;
    await as.interact({
      type: 'message_action',
      callback_id: 'docket_quick_capture',
      trigger_id: 'trigger-7',
      channel: { id: CHANNEL, name: 'launch' },
      message: { ts, user: 'UOTHER', text: `Card menu ${label}` },
    });
    await as.interact({
      type: 'view_submission',
      view: submitted(slack.last('views.open').args['view'] as Json),
    });
    const card = slack.last('chat.postMessage');
    const menu = element(card.args['blocks'], 'docket_anchor_card_overflow');
    const option = (menu['options'] as Json[]).find((item) =>
      JSON.stringify(item['text']).includes(label),
    );

    const result = await as.interact({
      type: 'block_actions',
      trigger_id: 'trigger-8',
      channel: { id: CHANNEL },
      message: { ts: card.ts },
      actions: [
        { action_id: 'docket_anchor_card_overflow', selected_option: assertDefined(option) },
      ],
    });

    expect(result).toMatchObject({ ok: true });
    expect(slack.to('chat.postEphemeral')).toHaveLength(1);
    expect(slack.refused).toEqual([]);
    await as.command('done');
  });

  it.each([
    'docket_unfurl_assign_to_me',
    'docket_unfurl_change_status',
    'docket_unfurl_add_to_today',
  ])('runs %s from a link preview', async (actionId) => {
    const saved = await taskByTitle('Draft the launch email');
    await send(orgSettings, '/settings', json('PATCH', { publicUnfurlEnabled: true }));
    slack.reset();
    await as.deliver({
      type: 'link_shared',
      user: PERSON,
      channel: CHANNEL,
      message_ts: `1790000001.${actionId.length}`,
      links: [{ url: `${env.WEB_URL}/orgs/${orgId}/tasks/${saved.id}` }],
    });
    await as.processed();
    const control = element(slack.last('chat.unfurl').args['unfurls'], actionId);
    const options = control['options'] as Json[] | undefined;

    const result = await as.interact({
      type: 'block_actions',
      channel: { id: CHANNEL },
      actions: [options ? { ...control, selected_option: options.at(-1) } : control],
    });

    expect(result).toMatchObject({ ok: true });
    expect(slack.refused).toEqual([]);
  });

  it('previews private work only to the person who pasted it', async () => {
    const saved = await taskByTitle('Draft the launch email');
    await db.update(schema.task).set({ visibility: 'private' }).where(eq(schema.task.id, saved.id));
    slack.reset();

    await as.deliver({
      type: 'link_shared',
      user: PERSON,
      channel: CHANNEL,
      message_ts: '1790000002.000100',
      links: [{ url: `${env.WEB_URL}/orgs/${orgId}/tasks/${saved.id}` }],
    });
    await as.processed();

    expect(slack.to('chat.unfurl')).toHaveLength(0);
    const preview = slack.last('chat.postEphemeral');
    expect(preview.args['user']).toBe(PERSON);
    expect(JSON.stringify(preview.args)).not.toContain('Draft the launch email');
  });

  it('disconnects when the app is removed from Slack', async () => {
    await as.deliver({ type: 'app_uninstalled' });

    const [connection] = await db
      .select({ status: schema.integration.status })
      .from(schema.integration)
      .where(eq(schema.integration.organizationId, orgId));
    expect(connection?.status).toBe('error');
    expect(await as.command('now')).toContain('Link your Slack account');
  });
});
