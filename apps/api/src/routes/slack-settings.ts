/**
 * `@docket/api` — Slack org settings, personal presence settings, and live Focus badge routes.
 *
 * @remarks
 * Exports two typed Hono sub-routers to mount without disturbing `integrations-slack.ts`:
 * - `slackOrgSettingsRoutes` → mount at `/:orgId/integrations/slack` inside `routes/orgs.ts`.
 * - `slackPersonalSettingsRoutes` (default export) → mount at `/me/slack` inside `app.ts`.
 *
 * All errors return application-owned copy only. Org mutations require `manage` capability.
 */
import { Hono } from 'hono';

import type { AppEnv } from '../context';
import { ApiError, AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import {
  loadSlackOrgSettingsView,
  loadSlackPersonalSettingsView,
  loadSlackPresenceSnapshot,
  setSlackPresencePaused,
  SlackOrgSettingsPatchSchema,
  SlackOrgSettingsViewSchema,
  SlackPausePresenceBodySchema,
  SlackPersonalSettingsPatchSchema,
  SlackPersonalSettingsViewSchema,
  SlackPresenceSnapshotSchema,
  SlackPresenceSyncError,
  updateSlackOrgSettings,
  updateSlackPersonalSettings,
} from '../services/slack/presence';

function rethrowPresenceError(error: unknown): never {
  if (error instanceof SlackPresenceSyncError) {
    if (error.code === 'slack_disconnected') {
      throw new ApiError(409, 'conflict', error.message);
    }
    if (error.code === 'slack_rate_limited') {
      throw new ApiError(429, 'rate_limited', error.message);
    }
    throw new ApiError(502, 'internal', error.message);
  }
  throw error;
}

interface SessionContextLike {
  get: (key: 'session') => AppEnv['Variables']['session'];
}

function requireUserId(c: SessionContextLike): string {
  const userId = c.get('session')?.user.id;
  if (!userId) throw new AuthError();
  return userId;
}

/** Org Settings → Connections → Slack routes (mount at `/:orgId/integrations/slack`). */
export const slackOrgSettingsRoutes = new Hono<AppEnv>()
  .get(
    '/settings',
    apiDoc({
      tag: 'Integrations',
      summary: 'Read workspace Slack settings',
      response: SlackOrgSettingsViewSchema,
      description:
        'Return the workspace Slack bot status, Focus privacy ceiling, default capture emoji, unfurl and Canvas settings, and reserved channel binding count.',
    }),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      return ok(c, SlackOrgSettingsViewSchema, await loadSlackOrgSettingsView(orgId));
    },
  )
  .patch(
    '/settings',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Update workspace Slack settings',
      capability: 'manage',
      response: SlackOrgSettingsViewSchema,
      description:
        'Update the organization Focus privacy ceiling, default capture emoji, public unfurl visibility toggle, and Canvas refresh toggle.',
    }),
    zJson(SlackOrgSettingsPatchSchema),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const patch = c.req.valid('json');
      try {
        return ok(c, SlackOrgSettingsViewSchema, await updateSlackOrgSettings(orgId, patch));
      } catch (error) {
        rethrowPresenceError(error);
      }
    },
  );

/** Personal Settings → Connections → Slack and Focus indicator routes (mount at `/me/slack`). */
export const slackPersonalSettingsRoutes = new Hono<AppEnv>()
  .get(
    '/presence',
    apiDoc({
      tag: 'Integrations',
      summary: 'Read active Slack presence sync state',
      response: SlackPresenceSnapshotSchema,
      description:
        'Return the caller’s live Slack presence sync status for the Immersive Focus indicator, including expiration timestamp, DND state, and pause flag.',
    }),
    async (c) => {
      const userId = requireUserId(c);
      return ok(c, SlackPresenceSnapshotSchema, await loadSlackPresenceSnapshot(userId));
    },
  )
  .post(
    '/presence/pause',
    apiDoc({
      tag: 'Integrations',
      summary: 'Pause or resume Slack presence sync',
      response: SlackPresenceSnapshotSchema,
      description:
        'Toggle outward Slack presence sync. Pausing immediately clears an active Focus or Work Schedule status and ends DND snooze when Docket started it.',
    }),
    zJson(SlackPausePresenceBodySchema),
    async (c) => {
      const userId = requireUserId(c);
      const { paused } = c.req.valid('json');
      try {
        return ok(c, SlackPresenceSnapshotSchema, await setSlackPresencePaused(userId, paused));
      } catch (error) {
        rethrowPresenceError(error);
      }
    },
  )
  .get(
    '/settings',
    apiDoc({
      tag: 'Integrations',
      summary: 'Read personal Slack presence settings',
      response: SlackPersonalSettingsViewSchema,
      description:
        'Return the caller’s personal Slack link status, Focus status and DND toggles, privacy limit bounded by the org ceiling, personal-workspace title setting, Work Schedule sync toggle, and personal capture emoji override.',
    }),
    async (c) => {
      const userId = requireUserId(c);
      return ok(c, SlackPersonalSettingsViewSchema, await loadSlackPersonalSettingsView(userId));
    },
  )
  .patch(
    '/settings',
    apiDoc({
      tag: 'Integrations',
      summary: 'Update personal Slack presence settings',
      response: SlackPersonalSettingsViewSchema,
      description:
        'Update personal Slack presence preferences. Chosen privacy levels are clamped against the organization privacy ceiling.',
    }),
    zJson(SlackPersonalSettingsPatchSchema),
    async (c) => {
      const userId = requireUserId(c);
      const patch = c.req.valid('json');
      try {
        return ok(
          c,
          SlackPersonalSettingsViewSchema,
          await updateSlackPersonalSettings(userId, patch),
        );
      } catch (error) {
        rethrowPresenceError(error);
      }
    },
  );

export default slackPersonalSettingsRoutes;
