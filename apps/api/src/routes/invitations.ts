/**
 * `@docket/api` — session-authenticated invitation preview and acceptance routes (mounted at `/v1/invitations`).
 *
 * @remarks
 * Intentionally mounted outside `orgContextMiddleware`: an invitee is not yet a member of the
 * target organization, so org-membership middleware would reject them with 404. Possession of the
 * opaque token authorizes previewing and accepting that invitation for the authenticated user.
 */
import { InvitationPreviewOut, MemberOut } from '@docket/identity-access/member-contract';
import { Hono } from 'hono';

import type { AppEnv } from '../context';
import { AuthError } from '../error';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zParam } from '../lib/validate';
import { enqueueSearchUpsert } from '../search/write-through';

import {
  acceptInvitationByToken,
  getInvitationPreview,
  toMemberOut,
  tokenParam,
} from './member-helpers';

const invitations = new Hono<AppEnv>()
  .get(
    '/:token',
    apiDoc({
      tag: 'Members',
      summary: 'Preview an invitation by token',
      response: InvitationPreviewOut,
      description:
        'Return the workspace name, target role, invited email, and effective status for an opaque invitation token so a prospective member can review the offer before accepting.',
    }),
    zParam(tokenParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      return ok(c, InvitationPreviewOut, await getInvitationPreview(c.req.valid('param').token));
    },
  )
  .post(
    '/:token/acceptance',
    apiDoc({
      tag: 'Members',
      summary: 'Accept an invitation by token',
      response: MemberOut,
      description:
        'Redeem a pending invitation token outside org-membership middleware and materialize the accepting user as a human Actor in the target workspace.',
    }),
    zParam(tokenParam),
    async (c) => {
      const session = c.get('session');
      if (!session?.user) throw new AuthError();
      const invitedActor = await acceptInvitationByToken(c.req.valid('param').token, session);
      await enqueueSearchUpsert(invitedActor.organizationId, 'actor', invitedActor.id);
      return ok(c, MemberOut, toMemberOut(invitedActor));
    },
  );

export default invitations;
