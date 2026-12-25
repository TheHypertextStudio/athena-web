/**
 * `@docket/api` — the agent work queue tools, `next_work` and `submit_work`.
 *
 * @remarks
 * An agent connected over MCP pulls one task at a time: `next_work` claims the best open task
 * it is allowed to pick up, and `submit_work` closes the claim with an outcome and
 * a summary. The queue itself lives in {@link import('../services/work-queue')}.
 */
import { DeliverableIds } from '@docket/work/attachment-contract';
import { TaskId } from '@docket/work/ids';
import { z } from 'zod';

import { currentProvenance } from '../lib/provenance/context';
import { SubmitOutcome, submitWork, type Claimant } from '../services/work-queue';
import { CAPABILITY_LABELS } from '../services/work-queue-candidates';
import { ClaimedWorkWithContext, NextWorkWithContext } from '../contracts/claimed-work';
import { nextWorkWithContext } from '../services/session-context/claimed';
import type { McpActor, McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { authorize, jsonResult, runTool, scopedActor } from './result';
import { mcpContextCaller } from './session-context-caller';
import { orgIdParam } from './tools-shared';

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

function registerNextWork(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'next_work',
    {
      title: 'Take the next task',
      description:
        'Claim the next open, unblocked, unclaimed task for this agent and mark it started.\n\nSelects work delegated to you, labeled agent-ready, or unassigned where the workspace allows it, ordered by priority then due date. Call again with the same session to keep the claim alive; it expires after 30 idle minutes. It returns any context added to the work and any answered blocker or requested changes. Finish with submit_work.',
      inputSchema: {
        orgId: orgIdParam,
        capabilities: z
          .array(z.enum(CAPABILITY_LABELS))
          .optional()
          .describe(
            'Capabilities you can serve. Tasks labeled with a capability you omit, such as lattice, are left for another agent.',
          ),
      },
      outputSchema: {
        work: ClaimedWorkWithContext.nullable().describe(
          'The claimed task, or null when nothing is ready.',
        ),
        needDescription: NextWorkWithContext.shape.needDescription,
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        const actor = await scopedActor(ctx, input.orgId, 'work:write');
        await authorize(actor, 'view', {
          kind: 'organization',
          id: input.orgId,
          orgId: input.orgId,
        });
        const result = await nextWorkWithContext(mcpContextCaller(ctx), {
          claimant: mcpClaimant(ctx, actor),
          capabilities: input.capabilities ?? [],
        });
        return jsonResult(result);
      }),
  );
}

function registerSubmitWork(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'submit_work',
    {
      title: 'Submit claimed work',
      description:
        'Close your claim on a task from next_work.\n\ndone completes it; needs_review leaves it started for a person to accept or send back; blocked asks a person blockerReason, or waits for blockerTaskId, and then returns to the queue. The summary is posted as a task comment with any attachmentIds.',
      inputSchema: {
        orgId: orgIdParam,
        taskId: TaskId.describe('The task you claimed with next_work.'),
        outcome: SubmitOutcome.describe('How the work ended.'),
        summary: z.string().min(1).describe('What you did, as markdown. Posted on the task.'),
        blockerReason: z
          .string()
          .min(1)
          .optional()
          .describe('For blocked: the question a person has to answer.'),
        blockerTaskId: TaskId.optional().describe('For blocked: the task that must finish first.'),
        attachmentIds: DeliverableIds.optional().describe(
          'Private deliverable drafts from upload_deliverable to attach to the summary.',
        ),
      },
      outputSchema: {
        claimId: z.string(),
        taskId: z.string(),
        outcome: SubmitOutcome,
        commentId: z.string().describe('The summary comment.'),
        state: z.string().describe("The task's workflow state after submission."),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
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
          blockerTaskId: input.blockerTaskId,
          attachmentIds: input.attachmentIds,
        });
        return jsonResult(result);
      }),
  );
}
