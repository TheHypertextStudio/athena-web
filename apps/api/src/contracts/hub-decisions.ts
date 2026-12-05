/**
 * `domain packages` — Hub decision queue DTOs.
 *
 * @remarks
 * Every pending agent proposal group the caller can decide, across all of their workspaces and
 * their personal Athena, with the context a person needs to decide without opening the session:
 * who asked, for which task, what the agent last said, and the literal proposed actions. Mobile
 * Home, widgets, and the web queue read the same projection. Deciding stays on the existing
 * session routes so approval keeps a single code path.
 */
import { z } from 'zod';

import { ProposalItemOut } from '@docket/athena/agent-contract';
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

/** The caller's decision queue. */
export const HubDecisionsOut = z
  .object({
    items: z
      .array(HubDecisionOut)
      .describe('Pending decisions, longest-waiting first, at most `limit` of them.'),
    total: z
      .number()
      .int()
      .nonnegative()
      .describe('How many decisions are pending in all, including any beyond `limit`.'),
  })
  .meta({ id: 'HubDecisionsOut', description: "The caller's cross-workspace decision queue." });
/** Hub decision queue value. */
export type HubDecisionsOut = z.infer<typeof HubDecisionsOut>;

/** Query for the decision queue. */
export const HubDecisionsQuery = z.object({
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(100)
    .default(50)
    .describe('The most decisions to return; `total` still counts every pending one.'),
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
  })
  .meta({ id: 'HubWorkingOut', description: 'Agents working across the caller’s workspaces.' });
/** Working agents value. */
export type HubWorkingOut = z.infer<typeof HubWorkingOut>;
