/**
 * `domain packages` — Hub "Needs you" and "Working now" DTOs.
 *
 * @remarks
 * Needs you is the one answer to "what is waiting on my decision": every pending agent proposal
 * group the caller can decide, and every agent question addressed to them, across all of their
 * workspaces and their personal Athena. Each item carries the context a person needs to act
 * without opening the session. Mobile Home, widgets, web Today, and the MCP brief read the same
 * projection. Acting stays on the existing routes (the proposal decision routes and
 * `POST /v1/me/elicitations/{id}/answer`) so each action keeps a single code path.
 */
import { z } from 'zod';

import { ProposalItemOut } from '@docket/athena/agent-contract';
import { ElicitationOut } from '@docket/athena/elicitation-api';
import { AgentSessionId } from '@docket/athena/ids';
import { ActorId, OrganizationId } from '@docket/identity-access/ids';
import { TaskId } from '@docket/work/ids';

/** Who is asking for the decision. */
export const HubDecisionAgent = z
  .object({
    actorId: ActorId.nullable().describe(
      "The registered agent's actor id; null for the caller's own Athena, which has no workspace actor.",
    ),
    name: z.string().describe('The display name to show as the asker.'),
    spawnLabel: z
      .string()
      .nullable()
      .describe(
        'For an agent Athena spawned, the work it was spawned for in plain words; otherwise null.',
      ),
  })
  .meta({ id: 'HubDecisionAgent', description: 'The agent asking for a decision.' });

/** The task a decision is about, when the session is bound to one the caller can see. */
export const HubDecisionTask = z
  .object({
    id: TaskId.describe('The Task id.'),
    organizationId: OrganizationId.describe('The workspace the Task belongs to.'),
    title: z.string().describe('The Task title.'),
  })
  .meta({ id: 'HubDecisionTask', description: 'The Task a pending decision concerns.' });

/** The person who started the agent's work, when that is someone other than the agent. */
export const HubDecisionRequester = z
  .object({
    actorId: ActorId.describe('The initiating actor.'),
    displayName: z.string().describe("The initiating actor's display name."),
  })
  .meta({ id: 'HubDecisionRequester', description: "Who started the agent's work." });

/** One pending proposal group, with its deciding context. */
export const HubDecisionOut = z
  .object({
    proposalGroupId: z.string().describe('The group id; decide it as one unit.'),
    sessionId: AgentSessionId.describe('The owning agent session.'),
    executorKind: z
      .enum(['athena', 'registered_agent'])
      .describe(
        'Which decision route applies: `athena` decides through `PUT /v1/me/athena/sessions/{id}/proposals/{groupId}/decision`; `registered_agent` through `PUT /v1/orgs/{organizationId}/sessions/{id}/proposals/{groupId}/decision`.',
      ),
    organizationId: OrganizationId.nullable().describe(
      "The workspace the decision belongs to: a registered agent's owning workspace, or Athena's current workspace focus. Null when Athena is working outside any workspace.",
    ),
    agent: HubDecisionAgent,
    task: HubDecisionTask.nullable().describe(
      'The Task the session is bound to, or null when it has none or the caller cannot see it.',
    ),
    requestedBy: HubDecisionRequester.nullable().describe(
      "The person who started the agent's work, or null when unknown or when it is the caller's own Athena.",
    ),
    rationale: z
      .string()
      .nullable()
      .describe(
        "The agent's most recent words in the session before it paused, bounded to 600 characters; null when it said nothing.",
      ),
    currentStep: z
      .string()
      .nullable()
      .describe('What the session reported it was doing when it paused, or null.'),
    requestedAt: z.string().describe('ISO-8601 instant of the oldest pending item in the group.'),
    items: z
      .array(ProposalItemOut)
      .min(1)
      .describe('The still-`proposed` actions, oldest-first, with their literal tool input.'),
  })
  .meta({ id: 'HubDecisionOut', description: 'A pending agent decision with its context.' });
/** Hub decision value. */
export type HubDecisionOut = z.infer<typeof HubDecisionOut>;

/** A proposal group waiting for Approve or Reject. */
export const HubNeedsYouDecision = HubDecisionOut.extend({
  kind: z.literal('decision').describe('An agent proposal to approve or reject.'),
}).meta({ id: 'HubNeedsYouDecision', description: 'A pending agent decision in Needs you.' });

/** An agent question addressed to the caller. */
export const HubNeedsYouQuestion = z
  .object({
    kind: z.literal('question').describe('An agent question to answer.'),
    organizationId: OrganizationId.nullable().describe(
      'The workspace the question belongs to, or null for purely personal work.',
    ),
    agent: HubDecisionAgent,
    requestedAt: z.string().describe('ISO-8601 instant the question was asked.'),
    question: ElicitationOut.describe(
      'The question with its declared answer shape; answer through `POST /v1/me/elicitations/{id}/answer`.',
    ),
  })
  .meta({ id: 'HubNeedsYouQuestion', description: 'A pending agent question in Needs you.' });

/** Work an agent finished and handed back for a person to check. */
export const HubNeedsYouReview = z
  .object({
    kind: z.literal('review').describe('Agent work submitted as `needs_review`, to check.'),
    claimId: z.string().describe('The work-queue claim the agent closed.'),
    organizationId: OrganizationId.describe('The workspace the Task belongs to.'),
    agent: HubDecisionAgent,
    task: HubDecisionTask,
    requestedAt: z.string().describe('ISO-8601 instant the agent submitted the work.'),
    summary: z
      .string()
      .nullable()
      .describe("The agent's summary of what it did, also posted as a comment on the Task."),
  })
  .meta({ id: 'HubNeedsYouReview', description: 'Agent work waiting for review in Needs you.' });

/** One thing waiting on the caller. */
export const HubNeedsYouItem = z
  .discriminatedUnion('kind', [HubNeedsYouDecision, HubNeedsYouQuestion, HubNeedsYouReview])
  .meta({
    id: 'HubNeedsYouItem',
    description: 'A decision, question, or review waiting on the caller.',
  });
/** Needs you item value. */
export type HubNeedsYouItem = z.infer<typeof HubNeedsYouItem>;

/** Everything waiting on the caller's decision or answer. */
export const HubNeedsYouOut = z
  .object({
    items: z
      .array(HubNeedsYouItem)
      .describe(
        'Time-sensitive questions first, then everything else longest-waiting first, at most `limit` of them.',
      ),
    total: z
      .number()
      .int()
      .nonnegative()
      .describe('How many items are waiting in all, including any beyond `limit`.'),
  })
  .meta({ id: 'HubNeedsYouOut', description: "What is waiting on the caller's decision." });
/** Needs you value. */
export type HubNeedsYouOut = z.infer<typeof HubNeedsYouOut>;

/** Query for the Hub queues. */
export const HubQueueQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50)
    .describe('The most items to return; `total` still counts every one.'),
});

/** One agent session that is working right now. */
export const HubAgentWorkOut = z
  .object({
    sessionId: AgentSessionId.describe('The working agent session.'),
    executorKind: z
      .enum(['athena', 'registered_agent'])
      .describe("`athena` for the caller's own Athena; `registered_agent` for a workspace agent."),
    organizationId: OrganizationId.nullable().describe(
      'The workspace the work belongs to, or null when Athena is working outside any workspace.',
    ),
    status: z
      .enum(['pending', 'running', 'awaiting_input'])
      .describe(
        '`pending` has not started, `running` is working, `awaiting_input` asked a question.',
      ),
    agent: HubDecisionAgent,
    task: HubDecisionTask.nullable().describe(
      'The Task the session works on, or null when it has none or the caller cannot see it.',
    ),
    currentStep: z
      .string()
      .nullable()
      .describe('What the session says it is doing now, in one line; null before its first step.'),
    currentStepAt: z
      .string()
      .nullable()
      .describe('ISO-8601 instant `currentStep` last changed, or null.'),
    startedAt: z
      .string()
      .nullable()
      .describe('ISO-8601 instant the session started running, or null while pending.'),
    questionId: z
      .string()
      .nullable()
      .describe(
        'For an agent waiting on the caller, the id of its question in Needs you; otherwise null. The question itself is listed only there.',
      ),
    lattice: z
      .object({
        machineName: z.string().nullable().describe('The paired machine doing the work.'),
        state: z
          .enum(['prepared', 'submitted', 'proposed'])
          .describe(
            '`prepared` is waiting to be sent, `submitted` is on the machine, `proposed` has a result waiting in Needs you.',
          ),
      })
      .nullable()
      .optional()
      .describe("Set when the work runs on the caller's Lattice machine rather than in Docket."),
  })
  .meta({ id: 'HubAgentWorkOut', description: 'An agent session working right now.' });
/** Working agent value. */
export type HubAgentWorkOut = z.infer<typeof HubAgentWorkOut>;

/** The agents working for the caller right now. */
export const HubWorkingOut = z
  .object({
    items: z
      .array(HubAgentWorkOut)
      .describe('Working sessions, most recently active first, at most `limit` of them.'),
    total: z.number().int().nonnegative().describe('How many sessions are working in all.'),
    latticeQueued: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe(
        "Tasks labeled `lattice` waiting for a free slot on the caller's Lattice machines.",
      ),
  })
  .meta({ id: 'HubWorkingOut', description: 'Agents working across the caller’s workspaces.' });
/** Working agents value. */
export type HubWorkingOut = z.infer<typeof HubWorkingOut>;
