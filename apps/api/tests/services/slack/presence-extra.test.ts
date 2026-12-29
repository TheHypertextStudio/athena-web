/**
 * `@docket/api` — edge-case tests for Slack presence core helpers and work schedule sync.
 */
import { MockSlackClient, SlackApiError } from '@docket/integrations';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@docket/db', () => ({
  db: {},
  account: {},
  integration: {},
  slackPresenceState: {},
}));

import {
  normalizeCaptureEmoji,
  normalizeProfileStatusEmoji,
  SlackCaptureEmojiSchema,
  SlackPresenceSyncError,
  syncFocusPresenceClear,
  syncFocusPresenceStart,
  syncWorkSchedulePresence,
  toPresenceSyncError,
  type SlackPresenceStateRecord,
  type SlackPresenceStore,
} from '../../../src/services/slack/presence';

interface InMemoryStore extends SlackPresenceStore {
  readonly rows: Map<string, SlackPresenceStateRecord>;
}

const IDS = {
  organizationId: 'org-1',
  userId: 'user-1',
  integrationId: 'int-1',
  teamId: 'T123',
  slackUserId: 'U123',
} as const;

function createInMemoryStore(initial?: SlackPresenceStateRecord): InMemoryStore {
  const rows = new Map<string, SlackPresenceStateRecord>();
  if (initial) rows.set(`${initial.userId}:${initial.teamId}`, initial);
  return {
    rows,
    async get(userId: string, teamId: string): Promise<SlackPresenceStateRecord | null> {
      return rows.get(`${userId}:${teamId}`) ?? null;
    },
    async upsert(record: SlackPresenceStateRecord): Promise<void> {
      rows.set(`${record.userId}:${record.teamId}`, record);
    },
  };
}

describe('syncWorkSchedulePresence edge cases', () => {
  it('skips when paused or disabled, handles blank place or custom day_off label, and honors expired focus', async () => {
    const client = new MockSlackClient();
    const nowMs = Date.now();
    const now = new Date(nowMs);
    const pastExp = Math.floor(nowMs / 1000) - 60;
    const store = createInMemoryStore({
      ...IDS,
      privacyLevel: 'task',
      orgCeiling: 'task',
      allowPersonalTitles: true,
      activeSource: 'focus',
      activeStatusText: 'Old focus',
      activeStatusEmoji: ':dart:',
      statusExpiration: pastExp,
      dndActive: false,
    });

    expect(
      await syncWorkSchedulePresence({
        ...IDS,
        client,
        store,
        paused: true,
        projection: { kind: 'mobile', until: null },
      }),
    ).toMatchObject({ synced: false, skipReason: 'paused' });

    expect(
      await syncWorkSchedulePresence({
        ...IDS,
        client,
        store,
        workScheduleSyncEnabled: false,
        projection: { kind: 'mobile', until: null },
      }),
    ).toMatchObject({ synced: false, skipReason: 'disabled' });

    const dayOff = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      now,
      projection: { kind: 'day_off', until: null, label: 'On vacation' },
    });
    expect(dayOff).toMatchObject({
      synced: true,
      activeSource: 'work_schedule:day_off',
      statusText: 'On vacation',
      statusExpiration: null,
    });

    const cleared = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      projection: { kind: 'place', placeName: '   ', until: null },
    });
    expect(cleared).toMatchObject({ synced: false, cleared: true, activeSource: null });

    await store.upsert({
      ...IDS,
      privacyLevel: 'project',
      orgCeiling: 'task',
      allowPersonalTitles: false,
      activeSource: 'focus',
      activeStatusText: 'Deep work',
      activeStatusEmoji: ':dart:',
      statusExpiration: null,
      dndActive: false,
    });
    expect(
      await syncWorkSchedulePresence({
        ...IDS,
        client,
        store,
        projection: { kind: 'mobile', until: null },
      }),
    ).toMatchObject({ synced: false, skipReason: 'focus_active', activeSource: 'focus' });
  });

  it('maps Slack API failures when clearing or applying schedule status', async () => {
    const store = createInMemoryStore({
      ...IDS,
      privacyLevel: 'project',
      orgCeiling: 'project',
      allowPersonalTitles: false,
      activeSource: 'work_schedule:place',
      activeStatusText: 'Working from Studio',
      activeStatusEmoji: ':round_pushpin:',
      statusExpiration: null,
      dndActive: false,
    });
    const failingClient = new MockSlackClient();
    failingClient.usersProfileSet = vi
      .fn()
      .mockRejectedValue(new SlackApiError('users.profile.set', 'ratelimited', 429));

    await expect(
      syncWorkSchedulePresence({
        ...IDS,
        client: failingClient,
        store,
        projection: { kind: 'none' },
      }),
    ).rejects.toMatchObject({ code: 'slack_rate_limited' });

    await expect(
      syncWorkSchedulePresence({
        ...IDS,
        client: failingClient,
        store,
        projection: { kind: 'mobile', until: null },
      }),
    ).rejects.toMatchObject({ code: 'slack_rate_limited' });
  });
});

describe('presence-core & syncFocusPresence edge branches', () => {
  it('handles emoji controls, colon edge cases, grapheme limits, and error mapping variants', () => {
    expect(SlackCaptureEmojiSchema.safeParse('a\x7fb').success).toBe(false);
    expect(SlackCaptureEmojiSchema.safeParse('a\u00a0b').success).toBe(false);
    expect(SlackCaptureEmojiSchema.safeParse('😀😃😄😁😆😅😂🤣😊').success).toBe(false);
    expect(normalizeCaptureEmoji('::')).toBe('::');
    expect(normalizeProfileStatusEmoji(':custom:')).toBe(':custom:');
    expect(normalizeProfileStatusEmoji(null)).toBe(':dart:');

    const existing = new SlackPresenceSyncError('slack_rate_limited', 'Already mapped.');
    expect(toPresenceSyncError(existing)).toBe(existing);
    expect(toPresenceSyncError(new SlackApiError('m', 'ratelimited', 200)).code).toBe(
      'slack_rate_limited',
    );
    expect(toPresenceSyncError(new SlackApiError('m', 'other', 429)).code).toBe(
      'slack_rate_limited',
    );
    expect(toPresenceSyncError(new SlackApiError('m', 'missing_scope', 200)).code).toBe(
      'slack_disconnected',
    );
    expect(toPresenceSyncError(new SlackApiError('m', 'server_error', 500)).code).toBe(
      'slack_sync_failed',
    );
    expect(toPresenceSyncError(new Error('network boom')).code).toBe('slack_sync_failed');
  });

  it('starts focus without DND or explicit now, and clears with explicit endDnd and error mapping', async () => {
    const client = new MockSlackClient();
    const store = createInMemoryStore();

    const started = await syncFocusPresenceStart({
      ...IDS,
      client,
      store,
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      userPrivacyLevel: 'project',
      allowPersonalTitles: true,
      enableDnd: false,
      projectName: 'Core',
      endsAt: new Date(Date.now() + 20 * 60_000),
    });
    expect(started.synced).toBe(true);
    expect(started.dndActive).toBe(false);
    expect(client.calls).toHaveLength(1);

    const clearedNoDnd = await syncFocusPresenceClear({
      ...IDS,
      client,
      store: createInMemoryStore(),
    });
    expect(clearedNoDnd).toEqual({ cleared: true, dndEnded: false });

    const failingClear = new MockSlackClient();
    failingClear.dndEndSnooze = vi.fn().mockRejectedValue(new Error('boom'));
    await expect(
      syncFocusPresenceClear({
        ...IDS,
        client: failingClear,
        store: createInMemoryStore(),
        endDnd: true,
        orgCeiling: 'generic',
        privacyLevel: 'generic',
        allowPersonalTitles: true,
      }),
    ).rejects.toMatchObject({ code: 'slack_sync_failed' });
  });
});
