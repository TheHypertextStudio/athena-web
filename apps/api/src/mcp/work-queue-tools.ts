/**
 * `@docket/api` — the agent work queue tools, `next_work` and `submit_work`.
 *
 * @remarks
 * An agent connected over MCP pulls one task at a time: `next_work` claims the best open task
 * delegated to it or labeled `agent-ready`, and `submit_work` closes the claim with an outcome and
 * a summary. The queue itself lives in {@link import('../services/work-queue')}.
 */
import { DeliverableIds } from '@docket/work/attachment-contract';
import { TaskId } from '@docket/work/ids';
import { z } from 'zod';

import { currentProvenance } from '../lib/provenance/context';
import {
  CAPABILITY_LABELS,
  ClaimedWork,
  nextWork,
  SubmitOutcome,
  submitWork,
  type Claimant,
} from '../services/work-queue';
import type { McpActor, McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { authorize, jsonResult, runTool, scopedActor } from './result';
import { orgIdParam } from './tools-shared';

/** Both queue tools change a task and neither repeats safely, so they share one annotation set. */
const QUEUE_ANNOTATIONS = {
  readOnlyHint: false,
  destructiveHint: false,
  idempotentHint: false,
  openWorldHint: false,
} as const;

/** The claimant an MCP call works as: its actor, OAuth client, and activity session. */
export function mcpClaimant(ctx: McpContext, actor: McpActor): Claimant {
  const provenance = currentProvenance();
  return {
    organizationId: actor.orgId,
    actorId: actor.actorId,
    isAgent: ctx.principal.kind === 'agent',
    clientId: ctx.clientId ?? null,
    clientName: ctx.clientName ?? null,
    sessionKey: provenance?.activitySessionId ?? provenance?.agentSessionId ?? null,
  };
}

/** Register `next_work` and `submit_work` on `server`. */
export function registerWorkQueueTools(server: McpRegistrar, ctx: McpContext): void {
  registerNextWork(server, ctx);
  registerSubmitWork(server, ctx);
}

/** Register `next_work`, which claims the best open task for the caller and starts it. */
function registerNextWork(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'next_work',
    {
      title: 'Take the next task',
      // Local models read only the first paragraph, so the claim rules sit after the break.
      description:
        'Claim the next open task delegated to you or labeled agent-ready, and mark it started.\n\nTasks are unblocked and unclaimed, ordered by priority then due date. Call again with the same session to keep the claim alive; it expires after 30 idle minutes. Finish with submit_work.',
      inputSchema: {
        orgId: orgIdParam,
        capabilities: z
          .array(z.enum(CAPABILITY_LABELS))
          .optional()
          .describe('Capabilities you serve; other capability tasks are skipped.'),
      },
      outputSchema: {
        work: ClaimedWork.nullable().describe('The claimed task, or null when nothing is ready.'),
      },
      annotations: QUEUE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const actor = await scopedActor(ctx, input.orgId, 'work:write');
        await authorize(actor, 'view', {
          kind: 'organization',
          id: input.orgId,
          orgId: input.orgId,
        });
        const result = await nextWork({
          claimant: mcpClaimant(ctx, actor),
          capabilities: input.capabilities ?? [],
        });
        return jsonResult(result);
      }),
  );
}

/** Register `submit_work`, which closes a claim with an outcome and a summary comment. */
function registerSubmitWork(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'submit_work',
    {
      title: 'Submit claimed work',
      description:
        'Close your claim on a task from next_work with an outcome and a summary.\n\ndone completes it; needs_review leaves it started for a person to check; blocked keeps it out of the queue until the task changes and needs blockerReason. The summary is posted as a task comment with any attachmentIds.',
      inputSchema: {
        orgId: orgIdParam,
        taskId: TaskId.describe('The task you claimed with next_work.'),
        outcome: SubmitOutcome,
        summary: z.string().min(1).describe('What you did, as markdown. Posted on the task.'),
        blockerReason: z
          .string()
          .min(1)
          .optional()
          .describe('Required when blocked: what stops the work.'),
        attachmentIds: DeliverableIds.optional().describe(
          'Deliverable drafts from upload_deliverable to attach.',
        ),
      },
      outputSchema: {
        claimId: z.string(),
        taskId: z.string(),
        outcome: SubmitOutcome,
        commentId: z.string().describe('The summary comment.'),
        state: z.string().describe("The task's workflow state after submission."),
      },
      annotations: QUEUE_ANNOTATIONS,
    },
    (input) =>
      runTool(async () => {
        const actor = await scopedActor(ctx, input.orgId, 'work:write');
        const result = await submitWork({
          claimant: mcpClaimant(ctx, actor),
          taskId: input.taskId,
          outcome: input.outcome,
          summary: input.summary,
          blockerReason: input.blockerReason,
          attachmentIds: input.attachmentIds,
        });
        return jsonResult(result);
      }),
  );
}
