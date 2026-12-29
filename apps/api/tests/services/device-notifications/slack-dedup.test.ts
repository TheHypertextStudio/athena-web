import { describe, expect, it } from 'vitest';

import {
  SLACK_ANDROID_PACKAGE_ID,
  extractWorkspaceNames,
  hasBoundedToken,
  isSlackAndroidApp,
  matchSlackWorkspaceGrant,
  type SlackNotificationMetadata,
  type SlackWorkspaceGrant,
} from '../../../src/services/device-notifications/slack-dedup';

function meta(overrides: Partial<SlackNotificationMetadata> = {}): SlackNotificationMetadata {
  return {
    id: '01K7A000000000000000000001',
    appId: SLACK_ANDROID_PACKAGE_ID,
    androidShortcutId: null,
    androidChannelId: null,
    threadId: null,
    sourceKey: '0|com.Slack|42|null|10123',
    subtitle: null,
    threadTitle: null,
    title: null,
    ...overrides,
  };
}

function grant(overrides: Partial<SlackWorkspaceGrant> = {}): SlackWorkspaceGrant {
  return {
    integrationId: 'intg_acme',
    organizationId: 'org_acme',
    externalWorkspaceId: 'T01234567',
    workspaceNames: ['acme corp', 'acme-corp'],
    ...overrides,
  };
}

describe('isSlackAndroidApp', () => {
  it('matches com.Slack case-insensitively and ignores surrounding whitespace', () => {
    expect(isSlackAndroidApp('com.Slack')).toBe(true);
    expect(isSlackAndroidApp('com.slack')).toBe(true);
    expect(isSlackAndroidApp(' COM.SLACK ')).toBe(true);
  });

  it('rejects non-Slack package ids', () => {
    expect(isSlackAndroidApp('com.google.android.gm')).toBe(false);
    expect(isSlackAndroidApp('com.slack.other')).toBe(false);
    expect(isSlackAndroidApp('com.discord')).toBe(false);
    expect(isSlackAndroidApp('')).toBe(false);
  });
});

describe('hasBoundedToken', () => {
  it('matches tokens bounded by delimiters or string edges case-insensitively', () => {
    expect(hasBoundedToken('T01234567', 'T01234567')).toBe(true);
    expect(hasBoundedToken('T01234567_messages', 'T01234567')).toBe(true);
    expect(hasBoundedToken('0|com.Slack|1|t01234567:C99|100', 'T01234567')).toBe(true);
    expect(hasBoundedToken('T-MOCK-C123', 'T-MOCK')).toBe(true);
  });

  it('rejects substring hits inside longer alphanumeric tokens', () => {
    expect(hasBoundedToken('T012345678', 'T01234567')).toBe(false);
    expect(hasBoundedToken('XT01234567', 'T01234567')).toBe(false);
    expect(hasBoundedToken('T-MOCK2', 'T-MOCK')).toBe(false);
    expect(hasBoundedToken('T01234567', '')).toBe(false);
  });
});

describe('extractWorkspaceNames', () => {
  it('normalizes and deduplicates workspace labels while skipping emails and single chars', () => {
    expect(
      extractWorkspaceNames({
        externalWorkspaceName: '  Acme Corp ',
        externalWorkspaceSlug: 'acme-corp',
        account: 'ACME CORP',
      }),
    ).toEqual(['acme corp', 'acme-corp']);

    expect(
      extractWorkspaceNames({
        externalWorkspaceName: 'A',
        account: 'ada@acme.example',
      }),
    ).toEqual([]);

    expect(extractWorkspaceNames(undefined)).toEqual([]);
  });
});

describe('matchSlackWorkspaceGrant', () => {
  it('matches connected grant by externalWorkspaceId across structural fields', () => {
    const g = grant();
    expect(matchSlackWorkspaceGrant(meta({ androidShortcutId: 'T01234567-C01234' }), [g])).toEqual({
      notificationId: '01K7A000000000000000000001',
      integrationId: g.integrationId,
      organizationId: g.organizationId,
      reason: 'external_workspace_id',
    });
    expect(matchSlackWorkspaceGrant(meta({ androidChannelId: 'T01234567_dm' }), [g])?.reason).toBe(
      'external_workspace_id',
    );
    expect(matchSlackWorkspaceGrant(meta({ threadId: 'T01234567:C99' }), [g])?.reason).toBe(
      'external_workspace_id',
    );
    expect(
      matchSlackWorkspaceGrant(meta({ sourceKey: '0|com.Slack|1|T01234567:C99|100' }), [g])?.reason,
    ).toBe('external_workspace_id');
  });

  it('refuses name fallback when an explicit unmatched Slack team id is present', () => {
    const g = grant({ externalWorkspaceId: 'T01234567', workspaceNames: ['acme corp'] });
    expect(
      matchSlackWorkspaceGrant(
        meta({
          androidChannelId: 'T09999999_messages',
          subtitle: 'Acme Corp',
          threadTitle: '#general (Acme Corp)',
        }),
        [g],
      ),
    ).toBeNull();
    expect(
      matchSlackWorkspaceGrant(
        meta({
          threadId: 'T-OTHER:C123',
          subtitle: 'Acme Corp',
        }),
        [g],
      ),
    ).toBeNull();
  });

  it('does not treat plain uppercase words in structural fields as team ids', () => {
    const g = grant({ externalWorkspaceId: 'T01234567', workspaceNames: ['acme corp'] });
    expect(
      matchSlackWorkspaceGrant(
        meta({
          androidChannelId: 'TIMESTAMP_CHANNEL',
          subtitle: 'Acme Corp',
        }),
        [g],
      )?.reason,
    ).toBe('workspace_name');
  });

  it('matches workspace name segments exactly and ignores partial prefix overlaps', () => {
    const g = grant({ externalWorkspaceId: null, workspaceNames: ['acme'] });
    expect(matchSlackWorkspaceGrant(meta({ subtitle: 'Acme' }), [g])?.reason).toBe(
      'workspace_name',
    );
    expect(
      matchSlackWorkspaceGrant(meta({ threadTitle: '#engineering (Acme)' }), [g])?.reason,
    ).toBe('workspace_name');
    expect(matchSlackWorkspaceGrant(meta({ threadTitle: '#ops · Acme' }), [g])?.reason).toBe(
      'workspace_name',
    );
    expect(matchSlackWorkspaceGrant(meta({ title: 'Ada — Acme' }), [g])?.reason).toBe(
      'workspace_name',
    );
    expect(matchSlackWorkspaceGrant(meta({ title: 'Acme - #general' }), [g])?.reason).toBe(
      'workspace_name',
    );

    expect(matchSlackWorkspaceGrant(meta({ subtitle: 'Acme Labs' }), [g])).toBeNull();
    expect(matchSlackWorkspaceGrant(meta({ threadTitle: '#general (Acme Labs)' }), [g])).toBeNull();
  });

  it('fails open when no workspace metadata matches, for non-Slack apps, or without grants', () => {
    const g = grant();
    expect(
      matchSlackWorkspaceGrant(meta({ title: 'Ada', threadTitle: '#general' }), [g]),
    ).toBeNull();
    expect(
      matchSlackWorkspaceGrant(
        meta({ appId: 'com.google.android.gm', androidChannelId: 'T01234567' }),
        [g],
      ),
    ).toBeNull();
    expect(matchSlackWorkspaceGrant(meta({ androidChannelId: 'T01234567' }), [])).toBeNull();
  });
});
