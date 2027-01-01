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
import { actor, db, integration, organization } from '@docket/db';
import { and, desc, eq, inArray } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { ApiError, AuthError, ConflictError } from '../error';
import { deferAfterResponse } from '../lib/after-response';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { buildSlackAuthorizeUrl, signSlackConnectState } from '../lib/slack-app';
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
import { reconcileSlackFocus } from '../services/slack/focus-sync';

/** Response shape of Slack OAuth install/connect initiation endpoints. */
const SlackInstallUrlOutSchema = z.object({ url: z.url() });

const SlackConnectQuerySchema = z.object({
  orgId: z.string().min(1).optional(),
});

const SLACK_NOT_CONFIGURED_COPY = 'Slack integration is not configured for this deployment.';

/** Apply a changed Slack preference to whatever timer is running now. */
function followFocus(userId: string): void {
  deferAfterResponse('slack-focus-status', () => reconcileSlackFocus(userId));
}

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

interface UserMembership {
  readonly actorId: string;
  readonly organizationId: string;
  readonly isPersonal: boolean;
}

function requireUserId(c: SessionContextLike): string {
  const userId = c.get('session')?.user.id;
  if (!userId) throw new AuthError();
  return userId;
}

async function findOrCreateOrgSlackIntegration(
  orgId: string,
  createdByActorId: string,
): Promise<typeof integration.$inferSelect> {
  const [existing] = await db
    .select()
    .from(integration)
    .where(and(eq(integration.organizationId, orgId), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  if (existing) return existing;

  const [inserted] = await db
    .insert(integration)
    .values({
      organizationId: orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: 'pending',
      createdBy: createdByActorId,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns the created row */
  if (!inserted) throw new Error('slack integration insert returned no row');
  return inserted;
}

async function findUserMemberships(userId: string): Promise<readonly UserMembership[]> {
  return db
    .select({
      actorId: actor.id,
      organizationId: actor.organizationId,
      isPersonal: organization.isPersonal,
    })
    .from(actor)
    .innerJoin(organization, eq(organization.id, actor.organizationId))
    .where(and(eq(actor.userId, userId), eq(actor.kind, 'human'), eq(actor.status, 'active')));
}

async function resolvePersonalSlackTarget(
  userId: string,
  requestedOrgId: string | undefined,
): Promise<typeof integration.$inferSelect> {
  if (requestedOrgId) {
    const [membership] = await db
      .select({ actorId: actor.id })
      .from(actor)
      .where(
        and(
          eq(actor.organizationId, requestedOrgId),
          eq(actor.userId, userId),
          eq(actor.kind, 'human'),
          eq(actor.status, 'active'),
        ),
      )
      .limit(1);
    if (!membership) {
      throw new ApiError(403, 'forbidden', 'You do not have access to this workspace.');
    }
    return findOrCreateOrgSlackIntegration(requestedOrgId, membership.actorId);
  }

  const memberships = await findUserMemberships(userId);
  if (memberships.length === 0) {
    throw new ConflictError('Join or create a workspace before linking Slack.', 'needs_workspace');
  }

  const orgIds = memberships.map((item) => item.organizationId);
  const [existing] = await db
    .select()
    .from(integration)
    .where(and(inArray(integration.organizationId, orgIds), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  if (existing) return existing;

  const fallback = memberships.find((item) => item.isPersonal) ?? memberships[0];
  /* v8 ignore next -- @preserve defensive: memberships is checked non-empty above */
  if (!fallback)
    throw new ConflictError('Join or create a workspace before linking Slack.', 'needs_workspace');
  return findOrCreateOrgSlackIntegration(fallback.organizationId, fallback.actorId);
}

/** Org Settings → Connections → Slack routes (mount at `/:orgId/integrations/slack`). */
export const slackOrgSettingsRoutes = new Hono<AppEnv>()
  .get(
    '/install-url',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Get the Slack workspace bot install URL',
      capability: 'manage',
      response: SlackInstallUrlOutSchema,
      description:
        'Find or create the workspace Slack integration and return a signed Slack OAuth v2 authorize URL for installing the workspace bot (`xoxb-`). Returns 409 when Slack app credentials are unset.',
    }),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const userId = requireUserId(c);
      const row = await findOrCreateOrgSlackIntegration(orgId, actorId);
      const state = signSlackConnectState({
        integrationId: row.id,
        orgId,
        userId,
        tier: 'bot',
      });
      const url = buildSlackAuthorizeUrl(state, { tier: 'bot' });
      if (!url) throw new ConflictError(SLACK_NOT_CONFIGURED_COPY, 'not_set_up');
      return ok(c, SlackInstallUrlOutSchema, { url });
    },
  )
  .get(
    '/settings',
    apiDoc({
      tag: 'Integrations',
      summary: 'Read workspace Slack settings',
      response: SlackOrgSettingsViewSchema,
      description:
        'Return the workspace Slack bot status, Focus privacy ceiling, default capture emoji, unfurl and Canvas settings, and channel binding count.',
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
    '/connect',
    apiDoc({
      tag: 'Integrations',
      summary: 'Get the personal Slack link URL',
      response: SlackInstallUrlOutSchema,
      description:
        'Return a signed Slack OAuth v2 authorize URL for linking the caller’s personal Slack user token (`xoxp-`) for Focus presence, DND snooze, and Work Schedule sync. Returns 409 when Slack app credentials are unset.',
    }),
    async (c) => {
      const userId = requireUserId(c);
      const parsed = SlackConnectQuerySchema.safeParse({ orgId: c.req.query('orgId') });
      const requestedOrgId = parsed.success ? parsed.data.orgId : undefined;
      const row = await resolvePersonalSlackTarget(userId, requestedOrgId);
      const state = signSlackConnectState({
        integrationId: row.id,
        orgId: row.organizationId,
        userId,
        tier: 'user_presence',
      });
      const url = buildSlackAuthorizeUrl(state, { tier: 'user_presence' });
      if (!url) throw new ConflictError(SLACK_NOT_CONFIGURED_COPY, 'not_set_up');
      return ok(c, SlackInstallUrlOutSchema, { url });
    },
  )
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
  .patch(
    '/presence',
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
        const snapshot = await setSlackPresencePaused(userId, paused);
        followFocus(userId);
        return ok(c, SlackPresenceSnapshotSchema, snapshot);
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
        const view = await updateSlackPersonalSettings(userId, patch);
        followFocus(userId);
        return ok(c, SlackPersonalSettingsViewSchema, view);
      } catch (error) {
        rethrowPresenceError(error);
      }
    },
  );

export default slackPersonalSettingsRoutes;
