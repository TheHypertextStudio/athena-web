/**
 * `@docket/api` — Slack channel-to-work-object binding and Canvas sync routes.
 *
 * @remarks
 * Mount at `/:orgId/integrations/slack` inside `apps/api/src/routes/orgs.ts` alongside
 * `slackOrgSettingsRoutes`. All mutating routes require `manage` capability.
 */
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import { SlackCanvasSyncResultSchema, syncChannelCanvas } from '../services/slack/canvas';
import {
  deleteChannelBinding,
  listBindableTargets,
  listChannelBindingsWithMeta,
  resolveBindingTeamId,
  SlackChannelBindingDeleteOutSchema,
  SlackChannelBindingListOutSchema,
  SlackChannelBindingTargetsOutSchema,
  SlackChannelBindingUpsertBodySchema,
  SlackChannelBindingViewSchema,
  upsertChannelBinding,
} from '../services/slack/channel-bindings';

const channelParamSchema = z.object({
  channelId: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[A-Za-z0-9_-]+$/),
});

const teamQuerySchema = z.object({
  teamId: z.string().min(1).max(64).optional(),
});

/** Org Settings → Connections → Slack channel binding routes (mount at `/:orgId/integrations/slack`). */
export const slackChannelBindingRoutes = new Hono<AppEnv>()
  .get(
    '/bindings',
    apiDoc({
      tag: 'Integrations',
      summary: 'List Slack channel bindings',
      response: SlackChannelBindingListOutSchema,
      description:
        'Return all Slack channel-to-work-object bindings for the organization alongside Paid Canvas entitlement status.',
    }),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      return ok(c, SlackChannelBindingListOutSchema, await listChannelBindingsWithMeta(orgId));
    },
  )
  .get(
    '/bindings/targets',
    apiDoc({
      tag: 'Integrations',
      summary: 'List bindable Docket work objects',
      response: SlackChannelBindingTargetsOutSchema,
      description:
        'Return non-archived public Projects, Initiatives, Programs, and Teams eligible for Slack channel binding.',
    }),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const targets = await listBindableTargets(orgId);
      return ok(c, SlackChannelBindingTargetsOutSchema, { targets });
    },
  )
  .put(
    '/bindings/:channelId',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Create or update a Slack channel binding',
      capability: 'manage',
      response: SlackChannelBindingViewSchema,
      description:
        'Bind one Slack channel to a single Project, Initiative, Program, or Team. Enabling living Channel Canvases requires an active Paid plan.',
    }),
    zJson(SlackChannelBindingUpsertBodySchema),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const channelId = c.req.param('channelId');
      const body = c.req.valid('json');
      const binding = await upsertChannelBinding({
        organizationId: orgId,
        integrationId: body.integrationId,
        teamId: body.teamId,
        channelId,
        channelName: body.channelName,
        targetKind: body.targetKind,
        targetId: body.targetId,
        broadcastMode: body.broadcastMode,
        canvasEnabled: body.canvasEnabled,
        createdBy: actorId,
      });
      return ok(c, SlackChannelBindingViewSchema, binding);
    },
  )
  .delete(
    '/bindings/:channelId',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Remove a Slack channel binding',
      capability: 'manage',
      response: SlackChannelBindingDeleteOutSchema,
      description:
        'Delete the Slack channel binding for the given channel ID. Does not modify Docket work objects or Slack messages.',
    }),
    zParam(channelParamSchema),
    zQuery(teamQuerySchema),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { channelId } = c.req.valid('param');
      const { teamId: requestedTeamId } = c.req.valid('query');
      const teamId = await resolveBindingTeamId(orgId, requestedTeamId, channelId);
      if (!teamId) {
        throw new NotFoundError('Channel binding not found.');
      }
      const deleted = await deleteChannelBinding(orgId, teamId, channelId);
      if (!deleted) {
        throw new NotFoundError('Channel binding not found.');
      }
      return ok(c, SlackChannelBindingDeleteOutSchema, {
        deleted: true,
        channelId,
        teamId,
      });
    },
  )
  .post(
    '/bindings/:channelId/sync-canvas',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Sync the living read-only Slack Canvas for a bound channel',
      capability: 'manage',
      response: SlackCanvasSyncResultSchema,
      description:
        'Create or update the pinned read-only Canvas for a bound Slack channel. Requires Canvas updates to be enabled and an active Paid plan.',
    }),
    zParam(channelParamSchema),
    zQuery(teamQuerySchema),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { channelId } = c.req.valid('param');
      const { teamId: requestedTeamId } = c.req.valid('query');
      const teamId = await resolveBindingTeamId(orgId, requestedTeamId, channelId);
      if (!teamId) {
        throw new NotFoundError('Channel binding not found.');
      }
      const outcome = await syncChannelCanvas({
        organizationId: orgId,
        teamId,
        channelId,
      });
      return ok(c, SlackCanvasSyncResultSchema, {
        status: outcome.status,
        canvasId: outcome.canvasId,
        reason: outcome.reason,
        syncedAt: outcome.syncedAt,
      });
    },
  );

export default slackChannelBindingRoutes;
