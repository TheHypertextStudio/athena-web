/**
 * `@docket/api` — sends a test's requests the way Slack sends them, and reads what Docket sent back.
 */
import { createHmac } from 'node:crypto';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { eq } from 'drizzle-orm';
import { expect, vi } from 'vitest';

import { flushDeferredWork } from '../../src/lib/after-response';

/** The signing secret the tests give the app. */
export const SIGNING_SECRET = 'e2e-signing-secret';

/** Any mounted route module. */
export interface Requester {
  readonly request: (path: string, init?: RequestInit) => Response | Promise<Response>;
}

/** A Slack payload or response. */
export type Json = Record<string, unknown>;

/** Who is doing what in Slack. */
export interface SlackDriverOptions {
  readonly edge: Requester;
  readonly events: Requester;
  readonly db: typeof DbModule.db;
  readonly schema: typeof DbModule;
  readonly teamId: string;
  readonly slackUserId: string;
  /** The channel slash commands are run in unless a test says otherwise. */
  readonly channelId: string;
}

/** Wait for the request and everything it deferred. */
export async function send(app: Requester, path: string, init?: RequestInit): Promise<Response> {
  const response = await app.request(path, init);
  await flushDeferredWork();
  return response;
}

/** A JSON request body. */
export function json(method: string, body: unknown): RequestInit {
  return { method, headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) };
}

function signed(body: string, contentType: string): RequestInit {
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', SIGNING_SECRET).update(`v0:${ts}:${body}`).digest('hex');
  return {
    method: 'POST',
    body,
    headers: {
      'content-type': contentType,
      'x-slack-signature': `v0=${signature}`,
      'x-slack-request-timestamp': ts,
    },
  };
}

const FORM = 'application/x-www-form-urlencoded';

/** Drive the slash command, interaction and event endpoints as one Slack user. */
export function createSlackDriver(options: SlackDriverOptions) {
  const { edge, events, db, schema, teamId, slackUserId } = options;
  let eventNumber = 0;

  /** Run `/docket <text>`, returning the reply's text. */
  async function command(text: string, channel = options.channelId): Promise<string> {
    const body = new URLSearchParams({
      command: '/docket',
      text,
      team_id: teamId,
      channel_id: channel,
      channel_name: 'launch',
      user_id: slackUserId,
      trigger_id: 'trigger-1',
    }).toString();
    const response = await send(edge, '/commands', signed(body, FORM));
    expect(response.status).toBe(200);
    const raw = await response.text();
    return raw ? String((JSON.parse(raw) as Json)['text']) : '';
  }

  /** Send what Slack sends when a person clicks, types or submits. */
  async function interact(payload: Json): Promise<Json> {
    const body = new URLSearchParams({
      payload: JSON.stringify({ team: { id: teamId }, user: { id: slackUserId }, ...payload }),
    }).toString();
    const response = await send(edge, '/interactions', signed(body, FORM));
    expect(response.status).toBe(200);
    return (await response.json()) as Json;
  }

  /** Deliver one Events API event. */
  async function deliver(event: Json): Promise<void> {
    eventNumber += 1;
    const body = JSON.stringify({
      type: 'event_callback',
      team_id: teamId,
      event_id: `Ev-${teamId}-${eventNumber}`,
      event,
    });
    const response = await send(events, '/slack', signed(body, 'application/json'));
    expect(response.status).toBe(200);
  }

  /** Wait for an event answered straight after the delivery, which nothing else can await. */
  async function processed(): Promise<void> {
    await vi.waitFor(async () => {
      const rows = await db
        .select({ id: schema.inboundEvent.externalEventId, status: schema.inboundEvent.status })
        .from(schema.inboundEvent)
        .where(eq(schema.inboundEvent.provider, 'slack'));
      const row = rows.find((item) => item.id.startsWith(`Ev-${teamId}-${eventNumber}:`));
      expect(row?.status).toBe('processed');
    });
    await flushDeferredWork();
  }

  return { command, interact, deliver, processed };
}

/** Every interactive element in a message or view. */
export function elements(node: unknown, found: Json[] = []): Json[] {
  if (Array.isArray(node)) node.forEach((item) => elements(item, found));
  else if (node && typeof node === 'object') {
    const record = node as Json;
    if (typeof record['action_id'] === 'string') found.push(record);
    Object.values(record).forEach((value) => elements(value, found));
  }
  return found;
}

/** The first control with this `action_id`. */
export function element(node: unknown, actionId: string): Json {
  return assertDefined(
    elements(node).find((item) => item['action_id'] === actionId),
    `no ${actionId} control`,
  );
}

/** The submitted form for a modal, keeping the values it opened with unless overridden. */
export function submitted(view: Json, overrides: Json = {}): Json {
  const values: Json = {};
  for (const block of view['blocks'] as Json[]) {
    const input = block['element'] as Json | undefined;
    if (block['type'] !== 'input' || !input) continue;
    const state = { value: input['initial_value'], selected_option: input['initial_option'] };
    values[String(block['block_id'])] = {
      [String(input['action_id'])]: overrides[String(block['block_id'])] ?? state,
    };
  }
  return { ...view, state: { values } };
}
