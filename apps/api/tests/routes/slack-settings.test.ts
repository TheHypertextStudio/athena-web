/**
 * `@docket/api` — HTTP route tests for Slack org settings and personal presence routes.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActorCtx, AppEnv, AuthSession } from '../../src/context';
import { onError } from '../../src/error';
import type * as PresenceModule from '../../src/services/slack/presence';
import { SlackPresenceSyncError } from '../../src/services/slack/presence-core';
import type {
  SlackOrgSettingsView,
  SlackPersonalSettingsView,
  SlackPresenceSnapshot,
} from '../../src/services/slack/presence-schemas';

const serviceMocks = vi.hoisted(() => ({
  loadSlackOrgSettingsView: vi.fn(),
  updateSlackOrgSettings: vi.fn(),
  loadSlackPersonalSettingsView: vi.fn(),
  updateSlackPersonalSettings: vi.fn(),
  loadSlackPresenceSnapshot: vi.fn(),
  setSlackPresencePaused: vi.fn(),
}));

vi.mock('../../src/product-capability', () => ({
  assertSharedWorkWritable: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/services/slack/presence', async (importOriginal) => {
  const actual = await importOriginal<typeof PresenceModule>();
  return { ...actual, ...serviceMocks };
});

import {
  slackOrgSettingsRoutes,
  slackPersonalSettingsRoutes,
} from '../../src/routes/slack-settings';

interface MountOptions {
  readonly capabilities?: readonly string[];
  readonly session?: AuthSession;
}

const ORG_VIEW: SlackOrgSettingsView = {
  organizationId: 'org-1',
  status: 'connected',
  workspaceName: 'Acme',
  teamId: 'T123',
  disconnectedMessage: null,
  settings: {
    privacyCeiling: 'project',
    defaultCaptureEmoji: 'pushpin',
    publicUnfurlEnabled: true,
    canvasRefreshEnabled: true,
  },
  channelBindingsCount: 0,
};

const PERSONAL_VIEW: SlackPersonalSettingsView = {
  status: 'connected',
  hasPersonalLink: true,
  workspaceName: 'Acme',
  teamId: 'T123',
  organizationId: 'org-1',
  orgCeiling: 'project',
  effectiveOrgPrivacyLevel: 'project',
  defaultCaptureEmoji: 'pushpin',
  disconnectedMessage: null,
  settings: {
    focusStatusEnabled: true,
    dndEnabled: true,
    privacyLevel: 'project',
    allowPersonalTitles: false,
    workScheduleSyncEnabled: true,
    personalCaptureEmoji: null,
    paused: false,
  },
};

const PRESENCE_SNAPSHOT: SlackPresenceSnapshot = {
  connected: true,
  paused: false,
  active: true,
  focusStatusEnabled: true,
  dndEnabled: true,
  workScheduleSyncEnabled: true,
  teamId: 'T123',
  workspaceName: 'Acme',
  activeSource: 'focus',
  statusText: 'Focusing · Launch',
  statusEmoji: ':dart:',
  statusExpiration: 1_900_000_000,
  dndActive: true,
  privacyLevel: 'project',
  orgCeiling: 'project',
  effectivePrivacyLevel: 'project',
  allowPersonalTitles: false,
  personalCaptureEmoji: null,
};

function buildSession(userId = 'user-1'): AuthSession {
  return {
    user: { id: userId, email: 'test@example.com', name: 'Test User' },
    session: { id: 'sess-1', userId, expiresAt: new Date(Date.now() + 60_000) },
  } as unknown as AuthSession;
}

function mountOrgApp(options: MountOptions = {}): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const actorCtx: ActorCtx = {
      orgId: 'org-1',
      actorId: 'actor-1',
      roleId: 'role-1',
      capabilities: options.capabilities ?? ['manage', 'contribute', 'view'],
    };
    c.set('actorCtx', actorCtx);
    c.set('session', options.session ?? buildSession());
    await next();
  });
  app.route('/:orgId/integrations/slack', slackOrgSettingsRoutes);
  app.onError(onError);
  return app;
}

function mountPersonalApp(session: AuthSession = buildSession()): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    c.set('session', session);
    await next();
  });
  app.route('/me/slack', slackPersonalSettingsRoutes);
  app.onError(onError);
  return app;
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('slackOrgSettingsRoutes', () => {
  it('returns org Slack settings on GET and updates on PATCH', async () => {
    serviceMocks.loadSlackOrgSettingsView.mockResolvedValue(ORG_VIEW);
    serviceMocks.updateSlackOrgSettings.mockResolvedValue(ORG_VIEW);
    const app = mountOrgApp();

    const getRes = await app.request('/org-1/integrations/slack/settings');
    expect(getRes.status).toBe(200);
    expect(await getRes.json()).toEqual(ORG_VIEW);
    expect(serviceMocks.loadSlackOrgSettingsView).toHaveBeenCalledWith('org-1');

    const patchRes = await app.request(
      '/org-1/integrations/slack/settings',
      jsonRequest('PATCH', { privacyCeiling: 'project' }),
    );
    expect(patchRes.status).toBe(200);
    expect(serviceMocks.updateSlackOrgSettings).toHaveBeenCalledWith('org-1', {
      privacyCeiling: 'project',
    });
  });

  it('rejects PATCH without manage capability', async () => {
    const app = mountOrgApp({ capabilities: ['view'] });
    const res = await app.request(
      '/org-1/integrations/slack/settings',
      jsonRequest('PATCH', { privacyCeiling: 'generic' }),
    );
    expect(res.status).toBe(403);
    expect(serviceMocks.updateSlackOrgSettings).not.toHaveBeenCalled();
  });

  it('maps SlackPresenceSyncError codes and rethrows unexpected errors', async () => {
    const app = mountOrgApp();

    serviceMocks.updateSlackOrgSettings.mockRejectedValueOnce(
      new SlackPresenceSyncError('slack_disconnected', 'Reconnect Slack.'),
    );
    expect(
      (
        await app.request(
          '/org-1/integrations/slack/settings',
          jsonRequest('PATCH', { privacyCeiling: 'generic' }),
        )
      ).status,
    ).toBe(409);

    serviceMocks.updateSlackOrgSettings.mockRejectedValueOnce(
      new SlackPresenceSyncError('slack_rate_limited', 'Rate limited.'),
    );
    expect(
      (
        await app.request(
          '/org-1/integrations/slack/settings',
          jsonRequest('PATCH', { privacyCeiling: 'generic' }),
        )
      ).status,
    ).toBe(429);

    serviceMocks.updateSlackOrgSettings.mockRejectedValueOnce(
      new SlackPresenceSyncError('slack_sync_failed', 'Failed.'),
    );
    expect(
      (
        await app.request(
          '/org-1/integrations/slack/settings',
          jsonRequest('PATCH', { privacyCeiling: 'generic' }),
        )
      ).status,
    ).toBe(502);

    serviceMocks.updateSlackOrgSettings.mockRejectedValueOnce(new Error('unexpected boom'));
    expect(
      (
        await app.request(
          '/org-1/integrations/slack/settings',
          jsonRequest('PATCH', { privacyCeiling: 'generic' }),
        )
      ).status,
    ).toBe(500);
  });
});

describe('slackPersonalSettingsRoutes', () => {
  it('returns 401 when session is missing on every personal route', async () => {
    const app = mountPersonalApp(null);
    expect((await app.request('/me/slack/presence')).status).toBe(401);
    expect(
      (await app.request('/me/slack/presence', jsonRequest('PATCH', { paused: true }))).status,
    ).toBe(401);
    expect((await app.request('/me/slack/settings')).status).toBe(401);
    expect(
      (await app.request('/me/slack/settings', jsonRequest('PATCH', { paused: true }))).status,
    ).toBe(401);
  });

  it('serves GET/PATCH for presence and personal settings', async () => {
    serviceMocks.loadSlackPresenceSnapshot.mockResolvedValue(PRESENCE_SNAPSHOT);
    serviceMocks.setSlackPresencePaused.mockResolvedValue({ ...PRESENCE_SNAPSHOT, paused: true });
    serviceMocks.loadSlackPersonalSettingsView.mockResolvedValue(PERSONAL_VIEW);
    serviceMocks.updateSlackPersonalSettings.mockResolvedValue(PERSONAL_VIEW);
    const app = mountPersonalApp();

    expect((await app.request('/me/slack/presence')).status).toBe(200);
    expect(serviceMocks.loadSlackPresenceSnapshot).toHaveBeenCalledWith('user-1');

    const pauseRes = await app.request(
      '/me/slack/presence',
      jsonRequest('PATCH', { paused: true }),
    );
    expect(pauseRes.status).toBe(200);
    expect(serviceMocks.setSlackPresencePaused).toHaveBeenCalledWith('user-1', true);

    expect((await app.request('/me/slack/settings')).status).toBe(200);
    expect(serviceMocks.loadSlackPersonalSettingsView).toHaveBeenCalledWith('user-1');

    const patchRes = await app.request(
      '/me/slack/settings',
      jsonRequest('PATCH', { allowPersonalTitles: true }),
    );
    expect(patchRes.status).toBe(200);
    expect(serviceMocks.updateSlackPersonalSettings).toHaveBeenCalledWith('user-1', {
      allowPersonalTitles: true,
    });
  });

  it('maps presence sync errors on PATCH /presence and PATCH /settings', async () => {
    const app = mountPersonalApp();

    serviceMocks.setSlackPresencePaused.mockRejectedValueOnce(
      new SlackPresenceSyncError('slack_rate_limited', 'Slow down.'),
    );
    expect(
      (await app.request('/me/slack/presence', jsonRequest('PATCH', { paused: true }))).status,
    ).toBe(429);

    serviceMocks.updateSlackPersonalSettings.mockRejectedValueOnce(
      new SlackPresenceSyncError('slack_disconnected', 'Reconnect.'),
    );
    expect(
      (await app.request('/me/slack/settings', jsonRequest('PATCH', { paused: true }))).status,
    ).toBe(409);
  });
});
