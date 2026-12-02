/**
 * Proposal listing, proposal editing, elicitation reply, and approval decision routes.
 */
import {
  ApprovalDecisionBody,
  AthenaMessageBody,
  AthenaSessionDetailOut,
  AthenaSessionSummaryOut,
  ProposalEditBody,
  ProposalGroupDecision,
  ProposalGroupOut,
  SessionActivityOut,
} from '@docket/athena/agent-contract';
import { Hono } from 'hono';
import type { z } from 'zod';

import { asynchronousRunnerEnabled, wakeWaitingAthenaGeneration } from '../../agent/async-runner';
import { assertHostedExecutionSurface } from '../../agent/execution-surface';
import {
  approveAndResume,
  approveGroupAndResume,
  approveLatestAndResume,
  resumeSessionExecution,
} from '../../agent/loop';
import { editProposalInput, latestProposedAction, listProposalGroups } from '../../agent/proposals';
import type { AppEnv } from '../../context';
import { pageOf, CursorQuery } from '../../contracts/pagination';
import { pageResultByKey } from '../../lib/list-cursor';
import { accepted, ok } from '../../lib/ok';
import { apiDoc } from '../../lib/openapi-route';
import { zJson, zParam, zQuery } from '../../lib/validate';
import { decideActivity, decideProposalGroup, replyToElicitation } from '../agent-session-approval';
import { activityParam, loadActivity, type SessionRow } from '../agent-session-helpers';
import { toPersonalActivityOut } from '../me-athena-activity';
import { personalSessionMonitor } from '../session-monitor';

import { personalDetail, personalSummaryForSession } from './queries';
import { activityDecisionBody, groupParam, loadOwnedSession, requestOwner } from './shared';
import { idParam } from '../agent-session-helpers';

interface DecideActivityInput {
  readonly session: SessionRow;
  readonly activityId: string;
  readonly body: z.infer<typeof activityDecisionBody>;
}

interface ReplyActivityInput {
  readonly session: SessionRow;
  readonly activityId: string;
  readonly text: string;
}

interface DecideGroupInput {
  readonly owner: string;
  readonly session: SessionRow;
  readonly groupId: string;
  readonly body: z.infer<typeof ProposalGroupDecision>;
}

/** Decide one gated activity and dispatch inline, async, or Lattice resumption. */
async function decideSingleActivity(input: DecideActivityInput): Promise<{
  readonly activity: z.input<typeof SessionActivityOut>;
  readonly asyncMode: boolean;
}> {
  const { session, activityId, body } = input;
  const orgId = session.contextOrganizationId ?? '';
  const decision = {
    decision: body.decision === 'approved' ? ('approve' as const) : ('reject' as const),
    ...(body.scope ? { scope: body.scope } : {}),
  };
  if (session.executionSurface === 'lattice') {
    await decideActivity(orgId, null, session.id, activityId, decision);
    return {
      activity: toPersonalActivityOut(await loadActivity(session.id, activityId)),
      asyncMode: false,
    };
  }
  if (asynchronousRunnerEnabled()) {
    await decideActivity(orgId, null, session.id, activityId, decision, { queueWake: true });
    await wakeWaitingAthenaGeneration(session.id);
    return {
      activity: toPersonalActivityOut(await loadActivity(session.id, activityId)),
      asyncMode: true,
    };
  }
  await approveAndResume(orgId, null, session.id, activityId, decision);
  return {
    activity: toPersonalActivityOut(await loadActivity(session.id, activityId)),
    asyncMode: false,
  };
}

/** Record an owner reply to an elicitation and resume durable execution. */
async function replyToActivityQuestion(input: ReplyActivityInput): Promise<{
  readonly activity: z.input<typeof SessionActivityOut>;
  readonly asyncMode: boolean;
}> {
  const { session, activityId, text } = input;
  assertHostedExecutionSurface(session);
  const workspaceId = session.contextOrganizationId ?? '';
  const asynchronous = asynchronousRunnerEnabled();
  const created = await replyToElicitation(
    workspaceId,
    session.id,
    activityId,
    text,
    asynchronous ? { queueWake: true } : {},
  );
  if (asynchronous) {
    await wakeWaitingAthenaGeneration(session.id);
    return { activity: toPersonalActivityOut(created), asyncMode: true };
  }
  await resumeSessionExecution(workspaceId, session.id);
  return { activity: toPersonalActivityOut(created), asyncMode: false };
}

/** Apply one decision across a proposal group or subset and return settled detail. */
async function decideGroupProposals(input: DecideGroupInput): Promise<{
  readonly detail: z.input<typeof AthenaSessionDetailOut>;
  readonly asyncMode: boolean;
}> {
  const { owner, session, groupId, body } = input;
  const verdict = body.decision === 'approved' ? 'approve' : 'reject';
  const orgId = session.contextOrganizationId ?? '';
  if (session.executionSurface === 'lattice') {
    await decideProposalGroup(orgId, null, session.id, groupId, verdict, body.activityIds);
    return { detail: await personalDetail(owner, session.id), asyncMode: false };
  }
  if (asynchronousRunnerEnabled()) {
    await decideProposalGroup(orgId, null, session.id, groupId, verdict, body.activityIds, {
      queueWake: true,
    });
    await wakeWaitingAthenaGeneration(session.id);
    return { detail: await personalDetail(owner, session.id), asyncMode: true };
  }
  await approveGroupAndResume(orgId, null, session.id, groupId, verdict, body.activityIds);
  return { detail: await personalDetail(owner, session.id), asyncMode: false };
}

/** Approve the latest pending action on a personal session and resume execution. */
async function approveLatestAction(
  owner: string,
  session: SessionRow,
): Promise<{
  readonly summary: z.input<typeof AthenaSessionSummaryOut>;
  readonly asyncMode: boolean;
}> {
  const orgId = session.contextOrganizationId ?? '';
  if (session.executionSurface === 'lattice') {
    const action = await latestProposedAction(session.id);
    await decideActivity(orgId, null, session.id, action.id, { decision: 'approve' });
    const current = await loadOwnedSession(owner, session.id);
    return { summary: await personalSummaryForSession(owner, current), asyncMode: false };
  }
  if (asynchronousRunnerEnabled()) {
    const action = await latestProposedAction(session.id);
    await decideActivity(
      orgId,
      null,
      session.id,
      action.id,
      { decision: 'approve' },
      { queueWake: true },
    );
    await wakeWaitingAthenaGeneration(session.id);
    const current = await loadOwnedSession(owner, session.id);
    return { summary: await personalSummaryForSession(owner, current), asyncMode: true };
  }
  const updated = await approveLatestAndResume(orgId, null, session.id);
  return { summary: await personalSummaryForSession(owner, updated), asyncMode: false };
}

/** Reject the latest pending action on a personal session and cancel hosted execution. */
async function rejectLatestAction(
  owner: string,
  session: SessionRow,
): Promise<z.input<typeof AthenaSessionSummaryOut>> {
  const orgId = session.contextOrganizationId ?? '';
  const asynchronous = asynchronousRunnerEnabled();
  const action = await latestProposedAction(session.id);
  if (session.executionSurface === 'lattice') {
    await decideActivity(orgId, null, session.id, action.id, { decision: 'reject' });
    const current = await loadOwnedSession(owner, session.id);
    return personalSummaryForSession(owner, current);
  }
  await decideActivity(
    orgId,
    null,
    session.id,
    action.id,
    { decision: 'reject' },
    asynchronous ? { queueWake: true, cancelSession: true } : {},
  );
  if (asynchronous) {
    const updated = await loadOwnedSession(owner, session.id);
    await wakeWaitingAthenaGeneration(session.id);
    return personalSummaryForSession(owner, updated);
  }
  const { transitionLifecycle } = await import('../agent-session-helpers');
  const updated = await transitionLifecycle(session, 'cancel');
  return personalSummaryForSession(owner, updated);
}

/** Proposal, elicitation, and approval decision sub-router for `/v1/me/athena`. */
export const decisionRoutes = new Hono<AppEnv>()
  .get(
    '/sessions/:id/proposals',
    apiDoc({
      tag: 'Athena',
      summary: 'List personal Athena proposals',
      response: pageOf(ProposalGroupOut),
      description:
        'List still-pending proposal groups in stable proposal-group-id order. Pages default to 50 groups, accept at most 100, and omit nextCursor at exhaustion. The session must belong to the caller.',
    }),
    zParam(idParam),
    zQuery(CursorQuery),
    async (c) => {
      const id = c.req.valid('param').id;
      const { cursor, limit } = c.req.valid('query');
      await loadOwnedSession(requestOwner(c), id);
      const items = await listProposalGroups(id, { cursor, limit });
      return ok(
        c,
        pageOf(ProposalGroupOut),
        pageResultByKey(items, limit, (item) => item.proposalGroupId),
      );
    },
  )
  .patch(
    '/sessions/:id/activity/:activityId/proposal',
    apiDoc({
      tag: 'Athena',
      summary: 'Edit a personal Athena proposal',
      response: SessionActivityOut,
      description:
        'Replace the stored input of one caller-owned still-pending proposal; approval later executes exactly the edited tool input.',
    }),
    zParam(activityParam),
    zJson(ProposalEditBody),
    async (c) => {
      const owner = requestOwner(c);
      const { id, activityId } = c.req.valid('param');
      await loadOwnedSession(owner, id);
      return ok(
        c,
        SessionActivityOut,
        toPersonalActivityOut(
          await editProposalInput(id, activityId, c.req.valid('json').input, {
            athenaOwnerUserId: owner,
          }),
        ),
      );
    },
  )
  .put(
    '/sessions/:id/activity/:activityId/decision',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Decide a personal Athena action',
      response: SessionActivityOut,
      description:
        'Record the owner’s decision on one gated action in their private session, and return the decided activity. `decision: "approved"` clears the approval-policy gate — the owner needs no assign capability here, and the stored tool still reauthorizes them before it applies. `decision: "rejected"` leaves the stored mutation unapplied. Pass `scope: "all_in_session"` to decide every pending action at once. Only the authenticated owner may decide; the session is private, so another user’s request is 404 rather than 403. Answers 202 when the durable runner takes the work.',
    }),
    zParam(activityParam),
    zJson(activityDecisionBody),
    async (c) => {
      const owner = requestOwner(c);
      const { id, activityId } = c.req.valid('param');
      const session = await loadOwnedSession(owner, id);
      const result = await decideSingleActivity({
        session,
        activityId,
        body: c.req.valid('json'),
      });
      return result.asyncMode
        ? accepted(c, SessionActivityOut, result.activity, personalSessionMonitor(id))
        : ok(c, SessionActivityOut, result.activity);
    },
  )
  .post(
    '/sessions/:id/activity/:activityId/reply',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Reply to a personal Athena question',
      response: SessionActivityOut,
      description:
        'Append the owner’s answer to one elicitation, resume durable execution when possible, and return the new application-visible response activity.',
    }),
    zParam(activityParam),
    zJson(AthenaMessageBody),
    async (c) => {
      const owner = requestOwner(c);
      const { id, activityId } = c.req.valid('param');
      const session = await loadOwnedSession(owner, id);
      const result = await replyToActivityQuestion({
        session,
        activityId,
        text: c.req.valid('json').body,
      });
      return result.asyncMode
        ? accepted(c, SessionActivityOut, result.activity, personalSessionMonitor(id))
        : ok(c, SessionActivityOut, result.activity);
    },
  )
  .put(
    '/sessions/:id/proposals/:groupId/decision',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Decide a personal proposal group',
      response: AthenaSessionDetailOut,
      description:
        'Record one decision across every pending action in a caller-owned proposal group — or the subset named by `activityIds` — and return the freshly settled private work. `decision: "approved"` reauthorizes each stored tool against the owner’s current permissions before applying it; `decision: "rejected"` applies none of them. Only the authenticated owner may decide. Answers 202 when the durable runner takes the work rather than finishing inline.',
    }),
    zParam(groupParam),
    zJson(ProposalGroupDecision),
    async (c) => {
      const owner = requestOwner(c);
      const { id, groupId } = c.req.valid('param');
      const session = await loadOwnedSession(owner, id);
      const result = await decideGroupProposals({
        owner,
        session,
        groupId,
        body: c.req.valid('json'),
      });
      return result.asyncMode
        ? accepted(c, AthenaSessionDetailOut, result.detail, personalSessionMonitor(id))
        : ok(c, AthenaSessionDetailOut, result.detail);
    },
  )
  .put(
    '/sessions/:id/decision',
    apiDoc({
      status: [200, 202],
      tag: 'Athena',
      summary: 'Decide the latest personal action',
      response: AthenaSessionSummaryOut,
      description:
        'Approve or reject the private session’s latest pending action without naming its activity ID. Approval checks the owner’s current permissions before applying the action and then continues the session. Rejection cancels the session without applying the action. Only the authenticated owner may decide. Use `PUT /sessions/{id}/activity/{activityId}/decision` when the client must identify the exact action or choose a wider scope. Docket returns 202 with a monitor URL when execution continues asynchronously.',
    }),
    zParam(idParam),
    zJson(ApprovalDecisionBody),
    async (c) => {
      const owner = requestOwner(c);
      const session = await loadOwnedSession(owner, c.req.valid('param').id);
      if (c.req.valid('json').decision === 'approved') {
        const result = await approveLatestAction(owner, session);
        return result.asyncMode
          ? accepted(c, AthenaSessionSummaryOut, result.summary, personalSessionMonitor(session.id))
          : ok(c, AthenaSessionSummaryOut, result.summary);
      }
      return ok(c, AthenaSessionSummaryOut, await rejectLatestAction(owner, session));
    },
  );
