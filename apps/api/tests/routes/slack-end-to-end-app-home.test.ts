/**
 * `@docket/api` — every App Home button and the forms they open, driven through the signed Slack
 * endpoints to a fake Slack that enforces the requested permissions.
 */
import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { env } from '../../src/env';
import { sealCredential } from '../../src/lib/credentials';
import { APP_HOME_ACTION_IDS } from '../../src/services/slack/app-home';
import { seedAllFiveNeedsYouKinds, seedSlackWorkspace } from '../services/slack/app-home-fixtures';
import { FakeSlack, FAKE_BOT_TOKEN } from '../support/fake-slack';
import { getDb } from '../support/routes-harness';
import {
  createSlackDriver,
  elements,
  SIGNING_SECRET,
  submitted,
  type Json,
  type Requester,
} from '../support/slack-driver';

vi.hoisted(() => {
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

const savedEnv = { ...env };

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let edge!: Requester;
let events!: Requester;
let slack!: FakeSlack;
let as!: ReturnType<typeof createSlackDriver>;
let person = '';
let teammate = '';
let workspaces = 0;
let orgId = '';
let ownerUserId = '';

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  edge = (await import('../../src/routes/integrations-slack')).default;
  events = (await import('../../src/routes/ingest')).default;
  Object.assign(env, { APP_MODE: 'staging', SLACK_SIGNING_SECRET: SIGNING_SECRET });
});

/** A fresh workspace with one of each thing that can need a person, so tests do not share them. */
beforeEach(async () => {
  workspaces += 1;
  const ws = await seedSlackWorkspace(db, schema, `e2ehome${workspaces}`);
  person = ws.ownerSlackId;
  teammate = ws.teammateSlackId;
  orgId = ws.orgId;
  ownerUserId = ws.ownerUserId;
  await seedAllFiveNeedsYouKinds(db, schema, ws, new Date());
  await db.insert(schema.account).values({
    accountId: `bot:${ws.teamId}`,
    providerId: 'slack',
    userId: ws.ownerUserId,
    accessToken: sealCredential(FAKE_BOT_TOKEN),
    scope: 'chat:write',
  });
  slack = new FakeSlack({ id: ws.teamId, name: 'Acme' }, person);
  vi.stubGlobal('fetch', slack.fetch);
  as = createSlackDriver({
    edge,
    events,
    db,
    schema,
    teamId: ws.teamId,
    slackUserId: person,
    channelId: 'CHOME',
  });
});

afterAll(() => {
  Object.assign(env, savedEnv);
  vi.unstubAllGlobals();
});

/** A mention the person has not seen. */
async function seedSinceStory(): Promise<void> {
  const occurredAt = new Date(Date.now() - 60_000);
  const [event] = await db
    .insert(schema.event)
    .values({
      organizationId: orgId,
      sourceSystem: 'docket',
      kind: 'comment',
      occurredAt,
      title: 'Comment on the launch',
      summary: 'Notes are ready.',
      detail: { schema: 'docket.state_change', fromState: null, toState: 'added' },
      dedupeKey: `since-${orgId}`,
    })
    .returning({ id: schema.event.id });
  await db.insert(schema.eventRecipient).values({
    eventId: assertDefined(event).id,
    userId: ownerUserId,
    organizationId: orgId,
    reason: 'mention',
    occurredAt,
  });
}

/** Open the Home tab and return the buttons Docket published. */
async function openHome(): Promise<Json[]> {
  slack.reset();
  await as.deliver({ type: 'app_home_opened', user: person, tab: 'home' });
  await as.processed();
  return elements(slack.last('views.publish').args['view']);
}

/** Press the first Home button with this `action_id`. */
async function press(actionId: string): Promise<Json> {
  const button = assertDefined(
    (await openHome()).find((item) => item['action_id'] === actionId),
    `App Home shows no ${actionId}`,
  );
  slack.reset();
  return as.interact({ type: 'block_actions', trigger_id: 'trigger', actions: [button] });
}

/** Fill every field of the form Docket just opened, then submit it. */
async function submitForm(): Promise<Json> {
  const view = slack.last('views.open').args['view'] as Json;
  const answers: Json = {};
  for (const block of view['blocks'] as Json[]) {
    const input = block['element'] as Json | undefined;
    if (!input) continue;
    const options = input['options'] as Json[] | undefined;
    answers[String(block['block_id'])] =
      input['type'] === 'users_select'
        ? { selected_user: teammate }
        : options
          ? { selected_option: options[0] }
          : { value: 'Looks right to me' };
  }
  slack.reset();
  return as.interact({ type: 'view_submission', view: submitted(view, answers) });
}

describe('Slack App Home, from button to Slack call', () => {
  it.each([
    ['answers a question', APP_HOME_ACTION_IDS.questionOpen],
    ['replies to blocked work', APP_HOME_ACTION_IDS.blockedOpen],
    ['sends context that was asked for', APP_HOME_ACTION_IDS.contextOpen],
    ['returns reviewed work with a note', APP_HOME_ACTION_IDS.reviewReturnOpen],
  ])('%s', async (_name, actionId) => {
    expect(await press(actionId)).toMatchObject({ ok: true });

    expect(await submitForm()).toEqual({});

    expect(slack.to('views.publish')).toHaveLength(1);
    expect(slack.refused).toEqual([]);
  });

  it('asks a teammate for context with a direct message', async () => {
    expect(await press(APP_HOME_ACTION_IDS.delegateOpen)).toMatchObject({ ok: true });

    expect(await submitForm()).toEqual({});

    expect(slack.last('chat.postMessage').args['channel']).toBe(teammate);
    expect(slack.refused).toEqual([]);
  });

  it('asks why on the third deferral', async () => {
    expect(await press(APP_HOME_ACTION_IDS.defer)).toMatchObject({ ok: true });
    // The same item comes back, already put off twice.
    await db
      .update(schema.needsYouHold)
      .set({ deferredUntil: new Date(0), deferCount: 2 })
      .where(eq(schema.needsYouHold.ownerUserId, ownerUserId));

    expect(await press(APP_HOME_ACTION_IDS.defer)).toMatchObject({ ok: true });
    expect(await submitForm()).toEqual({});

    expect(slack.refused).toEqual([]);
  });

  it.each([
    ['approves a proposed change', APP_HOME_ACTION_IDS.decisionApprove],
    ['rejects a proposed change', APP_HOME_ACTION_IDS.decisionReject],
    ['accepts reviewed work', APP_HOME_ACTION_IDS.reviewAccept],
    ['stops a working session', APP_HOME_ACTION_IDS.sessionStop],
    ['marks updates as caught up', APP_HOME_ACTION_IDS.sinceMarkCaughtUp],
  ])('%s', async (_name, actionId) => {
    // Something for "Since you last looked" to show.
    await seedSinceStory();

    expect(await press(actionId)).toMatchObject({ ok: true });

    expect(slack.to('views.publish')).toHaveLength(1);
    expect(slack.refused).toEqual([]);
  });
});
