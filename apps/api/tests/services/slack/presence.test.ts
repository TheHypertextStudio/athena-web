import { MockSlackClient, SlackApiError } from '@docket/integrations';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@docket/db', () => ({
  db: {},
  account: {},
  integration: {},
  slackPresenceState: {},
}));

import {
  clampPrivacyLevel,
  normalizeCaptureEmoji,
  normalizeProfileStatusEmoji,
  resolveEffectiveFocusStatus,
  SlackCaptureEmojiSchema,
  SlackPresenceSyncError,
  syncFocusPresenceClear,
  syncFocusPresenceStart,
  syncWorkSchedulePresence,
  type SlackPresenceStateRecord,
  type SlackPresenceStore,
} from '../../../src/services/slack/presence';

const IDS = {
  organizationId: 'org-1',
  userId: 'user-1',
  integrationId: 'int-1',
  teamId: 'T123',
  slackUserId: 'U123',
} as const;

function createInMemoryStore(initial?: SlackPresenceStateRecord): SlackPresenceStore & {
  readonly rows: Map<string, SlackPresenceStateRecord>;
} {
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

describe('resolveEffectiveFocusStatus', () => {
  it('defaults org work to the highest detail level permitted by the org privacy ceiling', () => {
    const generic = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'generic',
      projectName: 'Q1 Launch',
      taskTitle: 'Finalize booth manifest',
    });
    expect(generic).toMatchObject({
      effectiveLevel: 'generic',
      requestedLevel: 'generic',
      clampedByOrgCeiling: false,
      statusText: 'Focusing',
      statusEmoji: ':dart:',
    });

    const project = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'project',
      projectName: 'Q1 Launch',
      taskTitle: 'Finalize booth manifest',
    });
    expect(project).toMatchObject({
      effectiveLevel: 'project',
      requestedLevel: 'project',
      clampedByOrgCeiling: false,
      statusText: 'Focusing · Q1 Launch',
    });

    const task = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      projectName: 'Q1 Launch',
      taskTitle: 'Finalize booth manifest',
    });
    expect(task).toMatchObject({
      effectiveLevel: 'task',
      requestedLevel: 'task',
      clampedByOrgCeiling: false,
      statusText: 'Focusing · Finalize booth manifest',
    });
  });

  it('clamps user preference to the org privacy ceiling', () => {
    const clampedProject = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'project',
      userPrivacyLevel: 'task',
      projectName: 'Q1 Launch',
      taskTitle: 'Secret board deck',
    });
    expect(clampedProject).toMatchObject({
      effectiveLevel: 'project',
      requestedLevel: 'task',
      clampedByOrgCeiling: true,
      statusText: 'Focusing · Q1 Launch',
    });

    const clampedGeneric = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'generic',
      userPrivacyLevel: 'project',
      projectName: 'Q1 Launch',
      taskTitle: 'Secret board deck',
    });
    expect(clampedGeneric).toMatchObject({
      effectiveLevel: 'generic',
      requestedLevel: 'project',
      clampedByOrgCeiling: true,
      statusText: 'Focusing',
    });
  });

  it('respects a stricter personal privacy preference below the org ceiling', () => {
    const result = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      userPrivacyLevel: 'generic',
      projectName: 'Q1 Launch',
      taskTitle: 'Finalize booth manifest',
    });
    expect(result).toMatchObject({
      effectiveLevel: 'generic',
      requestedLevel: 'generic',
      clampedByOrgCeiling: false,
      statusText: 'Focusing',
    });
  });

  it('defaults personal-workspace tasks to generic unless allowPersonalTitles is enabled', () => {
    const hidden = resolveEffectiveFocusStatus({
      isPersonalWorkspace: true,
      orgCeiling: 'task',
      userPrivacyLevel: 'task',
      allowPersonalTitles: false,
      projectName: 'Health',
      taskTitle: 'Doctor appointment',
    });
    expect(hidden).toMatchObject({
      effectiveLevel: 'generic',
      clampedByOrgCeiling: false,
      statusText: 'Focusing',
    });

    const optedIn = resolveEffectiveFocusStatus({
      isPersonalWorkspace: true,
      orgCeiling: 'project',
      userPrivacyLevel: 'task',
      allowPersonalTitles: true,
      projectName: 'Personal Errands',
      taskTitle: 'Doctor appointment',
    });
    expect(optedIn).toMatchObject({
      effectiveLevel: 'project',
      requestedLevel: 'task',
      clampedByOrgCeiling: true,
      statusText: 'Focusing · Personal Errands',
    });
  });

  it('falls back cleanly when task title or project name is missing and truncates long text', () => {
    const noTask = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      projectName: 'Events',
      taskTitle: '   ',
    });
    expect(noTask).toMatchObject({ effectiveLevel: 'project', statusText: 'Focusing · Events' });

    const noLabels = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'task',
    });
    expect(noLabels).toMatchObject({ effectiveLevel: 'generic', statusText: 'Focusing' });

    const longTitle = 'A'.repeat(140);
    const truncated = resolveEffectiveFocusStatus({
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      taskTitle: longTitle,
    });
    expect(truncated.statusText.length).toBeLessThanOrEqual(100);
    expect(truncated.statusText.endsWith('…')).toBe(true);
  });
});

describe('privacy & emoji helpers', () => {
  it('clamps levels and normalizes standard and custom emojis', () => {
    expect(clampPrivacyLevel('task', 'project')).toBe('project');
    expect(clampPrivacyLevel('generic', 'task')).toBe('generic');
    expect(normalizeCaptureEmoji(':docket_capture:')).toBe('docket_capture');
    expect(normalizeCaptureEmoji('pushpin')).toBe('pushpin');
    expect(normalizeProfileStatusEmoji('headphones')).toBe(':headphones:');
    expect(normalizeProfileStatusEmoji('')).toBe(':dart:');

    expect(SlackCaptureEmojiSchema.safeParse('pushpin').success).toBe(true);
    expect(SlackCaptureEmojiSchema.safeParse(':custom-team_1:').success).toBe(true);
    expect(SlackCaptureEmojiSchema.safeParse('📌').success).toBe(true);
    expect(SlackCaptureEmojiSchema.safeParse('   ').success).toBe(false);
    expect(SlackCaptureEmojiSchema.safeParse('bad emoji').success).toBe(false);
    expect(SlackCaptureEmojiSchema.safeParse('bad\nemoji').success).toBe(false);
  });
});

describe('syncFocusPresenceStart & syncFocusPresenceClear', () => {
  it('sets status with explicit expiration, enables DND snooze, and persists state', async () => {
    const client = new MockSlackClient();
    const store = createInMemoryStore();
    const now = new Date('2026-12-29T14:45:00.000Z');
    const endsAt = new Date('2026-12-29T15:30:00.000Z');
    const expectedExpiration = Math.floor(endsAt.getTime() / 1000);

    const result = await syncFocusPresenceStart({
      ...IDS,
      client,
      store,
      isPersonalWorkspace: false,
      orgCeiling: 'project',
      projectName: 'Q1 Conference',
      taskTitle: 'Private task title',
      enableDnd: true,
      now,
      endsAt,
    });

    expect(result.synced).toBe(true);
    expect(result.status.statusText).toBe('Focusing · Q1 Conference');
    expect(result.statusExpiration).toBe(expectedExpiration);
    expect(result.dndActive).toBe(true);

    expect(client.calls).toEqual([
      {
        method: 'users.profile.set',
        payload: {
          profile: {
            statusText: 'Focusing · Q1 Conference',
            statusEmoji: ':dart:',
            statusExpiration: expectedExpiration,
          },
        },
      },
      {
        method: 'dnd.setSnooze',
        payload: { numMinutes: 45 },
      },
    ]);

    const saved = await store.get(IDS.userId, IDS.teamId);
    expect(saved).toMatchObject({
      activeSource: 'focus',
      activeStatusText: 'Focusing · Q1 Conference',
      statusExpiration: expectedExpiration,
      dndActive: true,
      orgCeiling: 'project',
    });
  });

  it('skips Slack API calls when paused or disabled', async () => {
    const client = new MockSlackClient();
    const store = createInMemoryStore();
    const endsAt = new Date('2026-12-29T15:30:00.000Z');

    const paused = await syncFocusPresenceStart({
      ...IDS,
      client,
      store,
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      paused: true,
      endsAt,
    });
    expect(paused).toMatchObject({ synced: false, skipReason: 'paused' });

    const disabled = await syncFocusPresenceStart({
      ...IDS,
      client,
      store,
      isPersonalWorkspace: false,
      orgCeiling: 'task',
      focusStatusEnabled: false,
      endsAt,
    });
    expect(disabled).toMatchObject({ synced: false, skipReason: 'disabled' });
    expect(client.calls).toHaveLength(0);
  });

  it('clears Slack status and ends DND snooze on pause or completion', async () => {
    const client = new MockSlackClient();
    const store = createInMemoryStore({
      ...IDS,
      privacyLevel: 'project',
      orgCeiling: 'project',
      allowPersonalTitles: false,
      activeSource: 'focus',
      activeStatusText: 'Focusing · Q1 Conference',
      activeStatusEmoji: ':dart:',
      statusExpiration: 1798558200,
      dndActive: true,
    });

    const cleared = await syncFocusPresenceClear({
      ...IDS,
      client,
      store,
    });

    expect(cleared).toEqual({ cleared: true, dndEnded: true });
    expect(client.calls).toEqual([
      {
        method: 'users.profile.set',
        payload: {
          profile: {
            statusText: '',
            statusEmoji: '',
            statusExpiration: 0,
          },
        },
      },
      {
        method: 'dnd.endSnooze',
        payload: {},
      },
    ]);

    const saved = await store.get(IDS.userId, IDS.teamId);
    expect(saved).toMatchObject({
      activeSource: null,
      activeStatusText: null,
      activeStatusEmoji: null,
      statusExpiration: null,
      dndActive: false,
    });
  });

  it('maps Slack provider errors to zero-leak application-owned copy', async () => {
    const failingClient = new MockSlackClient();
    failingClient.usersProfileSet = vi
      .fn()
      .mockRejectedValue(new SlackApiError('users.profile.set', 'token_revoked', 401));
    const store = createInMemoryStore();

    const error: unknown = await syncFocusPresenceStart({
      ...IDS,
      client: failingClient,
      store,
      isPersonalWorkspace: false,
      orgCeiling: 'generic',
      endsAt: new Date(Date.now() + 30 * 60_000),
    }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(SlackPresenceSyncError);
    expect(error).toMatchObject({ code: 'slack_disconnected' });
    expect((error as Error).message).not.toContain('token_revoked');
    expect((error as Error).message).toContain('Reconnect Slack');
  });
});

describe('syncWorkSchedulePresence', () => {
  it('projects dated days off (OOO), saved Places, and mobile states outward', async () => {
    const client = new MockSlackClient();
    const store = createInMemoryStore();
    const until = new Date('2026-12-30T00:00:00.000Z');
    const untilEpoch = Math.floor(until.getTime() / 1000);

    const ooo = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      projection: { kind: 'day_off', until },
    });
    expect(ooo).toMatchObject({
      synced: true,
      activeSource: 'work_schedule:day_off',
      statusText: 'Out of office',
      statusEmoji: ':palm_tree:',
      statusExpiration: untilEpoch,
    });

    const place = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      projection: { kind: 'place', placeName: 'Studio', until },
    });
    expect(place).toMatchObject({
      synced: true,
      activeSource: 'work_schedule:place',
      statusText: 'Working from Studio',
      statusEmoji: ':round_pushpin:',
    });

    const mobile = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      projection: { kind: 'mobile', until: null },
    });
    expect(mobile).toMatchObject({
      synced: true,
      activeSource: 'work_schedule:mobile',
      statusText: 'Mobile',
      statusEmoji: ':iphone:',
      statusExpiration: null,
    });

    const cleared = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      projection: { kind: 'none' },
    });
    expect(cleared).toMatchObject({ synced: false, cleared: true, activeSource: null });
  });

  it('yields when an unexpired Immersive Focus session owns the status', async () => {
    const client = new MockSlackClient();
    const now = new Date('2026-12-29T15:00:00.000Z');
    const futureExp = Math.floor(now.getTime() / 1000) + 1800;
    const store = createInMemoryStore({
      ...IDS,
      privacyLevel: 'project',
      orgCeiling: 'project',
      allowPersonalTitles: false,
      activeSource: 'focus',
      activeStatusText: 'Focusing · Launch',
      activeStatusEmoji: ':dart:',
      statusExpiration: futureExp,
      dndActive: true,
    });

    const result = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      now,
      projection: { kind: 'place', placeName: 'Studio', until: null },
    });

    expect(result).toMatchObject({
      synced: false,
      cleared: false,
      skipReason: 'focus_active',
      activeSource: 'focus',
    });
    expect(client.calls).toHaveLength(0);
  });

  it('does not clear non-schedule status when projection is none', async () => {
    const client = new MockSlackClient();
    const store = createInMemoryStore();

    const result = await syncWorkSchedulePresence({
      ...IDS,
      client,
      store,
      projection: { kind: 'none' },
    });

    expect(result).toMatchObject({
      synced: false,
      cleared: false,
      skipReason: 'not_schedule_owned',
    });
    expect(client.calls).toHaveLength(0);
  });
});
