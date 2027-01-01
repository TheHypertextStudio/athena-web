/**
 * `@docket/api` — DB-backed branch coverage tests for `router-context`.
 */
import { MockSlackClient, RealSlackClient } from '@docket/integrations';
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { env } from '../../../src/env';
import type { QuickCaptureOrgContext } from '../../../src/services/slack/router';
import {
  asRecord,
  buildBroadcastSlot,
  defaultLoadCaptureOrgContext,
  defaultLoadEmojiConfig,
  defaultResolveBotClient,
  extractActionValue,
  notifyEphemeral,
  parseShortcutEnvelope,
  parseSlackTsMs,
  readNestedString,
  readString,
  toRecordMap,
} from '../../../src/services/slack/router-context';
import { getDb } from '../../support/routes-harness';
import { nextRouterTestId, seedSlackWorkspace, type MutableEnv } from './router-branches-fixtures';

const mutableEnv = env as unknown as MutableEnv;

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let originalKey: string | undefined;
let originalAppMode: string;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

beforeEach(() => {
  originalKey = mutableEnv.CREDENTIALS_ENCRYPTION_KEY;
  originalAppMode = mutableEnv.APP_MODE;
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 9).toString('base64');
});

afterEach(() => {
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = originalKey;
  mutableEnv.APP_MODE = originalAppMode;
});

describe('router-context pure helpers', () => {
  it('handles record narrowing, nested reads, timestamp parsing, and action values', () => {
    expect(asRecord(null)).toBeNull();
    expect(asRecord(['a'])).toBeNull();
    expect(asRecord({ ok: true })).toEqual({ ok: true });
    expect(readString({ a: '', b: 1, c: 'hi' }, 'a')).toBeUndefined();
    expect(readString({ a: '', b: 1, c: 'hi' }, 'b')).toBeUndefined();
    expect(readString({ a: '', b: 1, c: 'hi' }, 'c')).toBe('hi');
    expect(readNestedString({ team: { id: 'T1' } }, 'team', 'id')).toBe('T1');
    expect(readNestedString({ team: null }, 'team', 'id')).toBeUndefined();

    expect(parseSlackTsMs(undefined, 99)).toBe(99);
    expect(parseSlackTsMs('not-a-number', 99)).toBe(99);
    expect(parseSlackTsMs('0', 99)).toBe(99);
    expect(parseSlackTsMs('-10', 99)).toBe(99);
    expect(parseSlackTsMs('1700000000.5', 99)).toBe(1700000000500);

    expect(toRecordMap(null)).toEqual({});
    expect(toRecordMap({ b1: { a1: {} } })).toEqual({ b1: { a1: {} } });

    expect(extractActionValue({ value: 'direct' })).toBe('direct');
    expect(extractActionValue({ selected_option: { value: 'sel' } })).toBe('sel');
    expect(extractActionValue({})).toBe('');
  });

  it('parses message shortcut envelopes and handles optional fields', () => {
    expect(parseShortcutEnvelope({})).toBeNull();
    const parsed = parseShortcutEnvelope({
      team: { id: 'T1' },
      user: { id: 'U1' },
      trigger_id: 'TRG',
      channel: { id: 'C1' },
      message: { ts: '1700000000.000100' },
    });
    expect(parsed).toEqual({
      teamId: 'T1',
      slackUserId: 'U1',
      triggerId: 'TRG',
      channelId: 'C1',
      channelName: 'C1',
      messageTs: '1700000000.000100',
      threadTs: '1700000000.000100',
      messageText: '',
      authorSlackUserId: null,
    });
  });

  it('skips notifyEphemeral when client or channel is absent and posts when both exist', async () => {
    const client = new MockSlackClient();
    const spy = vi.spyOn(client, 'chatPostEphemeral');
    await notifyEphemeral(null, 'C1', 'U1', 'hi');
    await notifyEphemeral(client, undefined, 'U1', 'hi');
    expect(spy).not.toHaveBeenCalled();

    await notifyEphemeral(client, 'C1', 'U1', 'hello');
    expect(spy).toHaveBeenCalledWith({ channel: 'C1', user: 'U1', text: 'hello' });
  });

  it('computes broadcast slots for personal and shared contexts', () => {
    const nowMs = Date.now();
    const sharedCtx: QuickCaptureOrgContext = {
      organizationName: 'Acme',
      isPersonalWorkspace: false,
      teams: [],
      channelBinding: null,
      recentBroadcastCount: 0,
    };
    const shared = buildBroadcastSlot('#general', sharedCtx, {
      isThreadReply: false,
      messageTimestampMs: nowMs - 30_000,
      nowMs,
      priority: 'urgent',
      assigneeActorId: 'act_2',
      capturerActorId: 'act_1',
    });
    expect(shared.slot.channelName).toBe('general');

    const personalCtx: QuickCaptureOrgContext = {
      ...sharedCtx,
      isPersonalWorkspace: true,
    };
    const personal = buildBroadcastSlot('notes', personalCtx, {
      isThreadReply: true,
      messageTimestampMs: nowMs - 30_000,
      nowMs,
    });
    expect(personal.defaultBroadcast).toBe(false);
    expect(personal.slot.disabled).toBe(true);
  });
});

describe('router-context database loaders', () => {
  it('resolves mock and real bot clients and falls back when disconnected', async () => {
    const missingTeam = nextRouterTestId('T_MISS_');
    expect(await defaultResolveBotClient(missingTeam)).toBeInstanceOf(MockSlackClient);

    mutableEnv.APP_MODE = 'production';
    expect(await defaultResolveBotClient(missingTeam)).toBeNull();
    mutableEnv.APP_MODE = 'test';

    const mockWs = await seedSlackWorkspace(db, schema, { botToken: 'mock-bot' });
    expect(await defaultResolveBotClient(mockWs.slackTeamId)).toBeInstanceOf(MockSlackClient);

    const plainMockWs = await seedSlackWorkspace(db, schema, { botToken: 'mock' });
    expect(await defaultResolveBotClient(plainMockWs.slackTeamId)).toBeInstanceOf(MockSlackClient);

    const realWs = await seedSlackWorkspace(db, schema, { botToken: 'xoxb-real-token-value' });
    expect(await defaultResolveBotClient(realWs.slackTeamId)).toBeInstanceOf(RealSlackClient);

    const noBotWs = await seedSlackWorkspace(db, schema, { botToken: null });
    expect(await defaultResolveBotClient(noBotWs.slackTeamId)).toBeInstanceOf(MockSlackClient);
  });

  it('loads org context, channel bindings, and emoji preferences from the database', async () => {
    const ws = await seedSlackWorkspace(db, schema, {
      bindChannelId: 'C_BOUND',
      config: {
        slackOrgSettings: { defaultCaptureEmoji: 'pushpin' },
        slackUserPreferences: {},
      },
    });
    await db
      .update(schema.integration)
      .set({
        config: {
          slackOrgSettings: { defaultCaptureEmoji: 'pushpin' },
          slackUserPreferences: { [ws.userId]: { personalCaptureEmoji: 'rocket' } },
        },
      })
      .where(eq(schema.integration.id, ws.integrationId));

    const ctx = await defaultLoadCaptureOrgContext(ws.caller, 'C_BOUND');
    expect(ctx.teams.length).toBeGreaterThanOrEqual(1);
    expect(ctx.channelBinding).toMatchObject({ channelName: 'bound-chan', targetKind: 'team' });

    const missingCtx = await defaultLoadCaptureOrgContext(
      { ...ws.caller, organizationId: nextRouterTestId('org_missing_') },
      'C_NONE',
    );
    expect(missingCtx).toEqual({
      boundParent: null,
      organizationName: 'Workspace',
      isPersonalWorkspace: false,
      teams: [],
      channelBinding: null,
      recentBroadcastCount: 0,
    });

    const emojis = await defaultLoadEmojiConfig(ws.caller);
    expect(emojis).toEqual({ orgEmojis: ['pushpin'], userEmojis: ['rocket'] });

    const emptyWs = await seedSlackWorkspace(db, schema, { config: {} });
    expect(await defaultLoadEmojiConfig(emptyWs.caller)).toEqual({});
  });
});
