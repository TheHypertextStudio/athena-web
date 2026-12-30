/**
 * `@docket/api` — `slack_thread` attachment endpoints.
 *
 * @remarks
 * Provides live on-demand thread inspection, permission-gated replies, and non-destructive
 * unlinking for `slack_thread` attachments:
 * - `GET /orgs/:orgId/attachments/:id/slack-thread`
 * - `POST /orgs/:orgId/attachments/:id/slack-thread/reply`
 * - `DELETE /orgs/:orgId/attachments/:id/slack-thread`
 *
 * Mount on `app` inside `apps/api/src/app.ts` (see Wave 2 integration note).
 */
import { Hono } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zJson, zParam, zQuery } from '../lib/validate';
import { orgContextMiddleware } from '../permissions/org-context-middleware';
import {
  fetchSlackThreadAttachmentMessages,
  proposeSlackConnectThreadReply,
  replyToSlackThreadAttachment,
  SlackThreadProposalOut,
  SlackThreadReadOut,
  SlackThreadReplyBody,
  SlackThreadReplyOut,
  SlackThreadUnlinkOut,
  unlinkSlackThreadAttachment,
} from '../services/slack/capture';

const threadParam = z.object({
  orgId: z.string().min(1),
  id: z.string().min(1),
});

const threadQuery = z.object({
  limit: z.coerce.number().int().min(1).max(200).optional(),
});

/** Typed Hono sub-router for `slack_thread` attachment drawer operations. */
export const slackThreadAttachmentRoutes = new Hono<AppEnv>()
  .use('/orgs/:orgId/attachments/:id/slack-thread', orgContextMiddleware)
  .use('/orgs/:orgId/attachments/:id/slack-thread/*', orgContextMiddleware)
  .get(
    '/orgs/:orgId/attachments/:id/slack-thread',
    apiDoc({
      tag: 'Tasks',
      summary: 'Read live Slack thread replies for an attachment',
      response: SlackThreadReadOut,
      description:
        'Fetches live replies on demand from Slack for one `slack_thread` attachment using the caller or workspace grant. Verifies org isolation and host subject access before calling Slack.',
    }),
    zParam(threadParam),
    zQuery(threadQuery),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const { limit } = c.req.valid('query');
      const result = await fetchSlackThreadAttachmentMessages({
        orgId,
        actorId,
        userId: session.user.id,
        attachmentId: id,
        ...(limit !== undefined ? { limit } : {}),
      });
      return ok(c, SlackThreadReadOut, result);
    },
  )
  .post(
    '/orgs/:orgId/attachments/:id/slack-thread/reply',
    apiDoc({
      tag: 'Tasks',
      summary: 'Reply to a linked Slack thread',
      capability: 'contribute',
      response: SlackThreadReplyOut,
      description:
        'Posts a reply inside the linked Slack thread. Slack Connect channels require a paid entitlement and an approved draft snapshot ID from Docket.',
    }),
    zParam(threadParam),
    zJson(SlackThreadReplyBody),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const result = await replyToSlackThreadAttachment({
        orgId,
        actorId,
        userId: session.user.id,
        attachmentId: id,
        text: body.text,
        ...(body.approvedActivityId ? { approvedActivityId: body.approvedActivityId } : {}),
      });
      return ok(c, SlackThreadReplyOut, result);
    },
  )
  .post(
    '/orgs/:orgId/attachments/:id/slack-thread/proposals',
    apiDoc({
      tag: 'Tasks',
      summary: 'Propose an approval-gated Slack Connect thread reply',
      capability: 'contribute',
      response: SlackThreadProposalOut,
      description:
        'Creates a pending Athena proposal storing an immutable SHA-256 snapshot of the exact Slack Connect reply text for human approval inside Docket.',
    }),
    zParam(threadParam),
    zJson(SlackThreadReplyBody),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const body = c.req.valid('json');
      const result = await proposeSlackConnectThreadReply({
        orgId,
        actorId,
        userId: session.user.id,
        attachmentId: id,
        text: body.text,
      });
      return ok(c, SlackThreadProposalOut, result);
    },
  )
  .delete(
    '/orgs/:orgId/attachments/:id/slack-thread',
    apiDoc({
      tag: 'Tasks',
      summary: 'Unlink a Slack thread attachment',
      capability: 'contribute',
      response: SlackThreadUnlinkOut,
      description:
        'Non-destructively unlinks the `slack_thread` attachment by soft-archiving it. Leaves the host Docket record and all Slack messages intact.',
    }),
    zParam(threadParam),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      const result = await unlinkSlackThreadAttachment({
        orgId,
        actorId,
        attachmentId: id,
      });
      return ok(c, SlackThreadUnlinkOut, result);
    },
  );

export default slackThreadAttachmentRoutes;
