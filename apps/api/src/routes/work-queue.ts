/**
 * REST access to the agent work queue: `POST /v1/orgs/:orgId/work-queue/next` and `/submit`.
 *
 * @remarks
 * The same queue the `next_work` and `submit_work` MCP tools serve, for agents that speak REST.
 * Send `Docket-Activity-Session` to keep separate claims for separate agent sessions of one
 * connection; the claim belongs to the caller, its OAuth client, and that session key.
 */
import { DeliverableIds } from '@docket/work/attachment-contract';
import { TaskId } from '@docket/work/ids';
import { Hono, type Context } from 'hono';
import { z } from 'zod';

import type { AppEnv } from '../context';
import { ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { currentProvenance } from '../lib/provenance/context';
import { zJson } from '../lib/validate';
import { requestUserId } from './agent-session-helpers';
import { SubmitOutcome, SubmitWorkResult, submitWork, type Claimant } from '../services/work-queue';
import { CAPABILITY_LABELS } from '../services/work-queue-candidates';
import { NextWorkWithContext } from '../contracts/claimed-work';
import { nextWorkWithContext } from '../services/session-context/claimed';

const nextBody = z.object({
  capabilities: z.array(z.enum(CAPABILITY_LABELS)).optional(),
});

const submitBody = z.object({
  taskId: TaskId,
  outcome: SubmitOutcome,
  summary: z.string().min(1),
  blockerReason: z.string().min(1).optional(),
  blockerTaskId: TaskId.optional(),
  attachmentIds: DeliverableIds.optional(),
});

/** The claimant a REST call works as. */
function restClaimant(c: Context<AppEnv>): Claimant {
  const { orgId, actorId } = c.get('actorCtx');
  const principal = c.get('principal');
  const provenance = currentProvenance();
  const oauth = principal?.kind === 'oauth' ? principal : null;
  return {
    organizationId: orgId,
    actorId,
    isAgent: false,
    clientId: oauth?.clientId ?? null,
    clientName: oauth?.clientName ?? null,
    sessionKey: provenance?.activitySessionId ?? provenance?.agentSessionId ?? null,
  };
}

const workQueueRouter = new Hono<AppEnv>()
  .post(
    '/next',
    apiDoc({
      tag: 'Agents',
      summary: 'Claim the next task',
      response: NextWorkWithContext,
      description:
        "Claim the best open task the caller may pick up: delegated to it, labeled `agent-ready`, or, when the workspace's `agentPickup` setting is `unassigned`, described and taken by no one. Tasks must be unblocked and unclaimed, and are ordered by priority, due date, then age. The task moves to its team's first started state. A caller that already holds a claim gets it back with its 30-minute idle clock reset. `answeredBlocker` is the newest answer to a blocker on the task, and `requestedChanges` is what a person last asked to change after reviewing it. `context` holds notes, links and files people added to the work, and is deleted when the claim closes. `work` is null when nothing is ready, and `needDescription` then counts tasks left out only because they have no description.",
    }),
    zJson(nextBody),
    async (c) => {
      const body = c.req.valid('json');
      const result = await nextWorkWithContext(
        { kind: 'user', userId: requestUserId(c) },
        { claimant: restClaimant(c), capabilities: body.capabilities ?? [] },
      );
      return ok(c, NextWorkWithContext, result);
    },
  )
  .post(
    '/submit',
    apiDoc({
      tag: 'Agents',
      summary: 'Submit claimed work',
      response: SubmitWorkResult,
      description:
        "Close the caller's claim on a task. `done` completes the task, `needs_review` leaves it started for a person, and `blocked` keeps it out of the queue until someone answers `blockerReason` in Needs you, or until the task named by `blockerTaskId` closes. The summary is posted as a task comment with any deliverables.",
    }),
    zJson(submitBody),
    async (c) => {
      const body = c.req.valid('json');
      const result = await submitWork({ claimant: restClaimant(c), ...body });
      return ok(c, SubmitWorkResult, result);
    },
  );

export default workQueueRouter;
