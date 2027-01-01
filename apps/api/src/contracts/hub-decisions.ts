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
import { DeferralReason } from '@docket/planning/deferral';
import { ExternalResourceId } from '@docket/connections/ids';
import { AttachmentKind } from '@docket/work/attachment-contract';
import { AttachmentId, TaskId } from '@docket/work/ids';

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

/** Someone or something that supplied context for a Needs you item. */
export const HubContextSource = z
  .object({
    title: z.string().describe('What the source is called.'),
    url: z.string().nullable().describe('Where to open it, or null when it has no link.'),
  })
  .meta({ id: 'HubContextSource', description: 'A source the gathered context points to.' });

/** Context gathered after the caller delegated an item. */
export const HubNeedsYouContext = z
  .object({
    from: z
      .object({
        actorId: ActorId.nullable().describe("The person's actor id; null for Athena."),
        name: z.string().describe('Who gathered the context.'),
      })
      .describe('Who gathered the context.'),
    summary: z.string().describe('What they found, as Markdown.'),
    at: z.string().describe('ISO-8601 instant the context arrived.'),
    sources: z.array(HubContextSource).describe('The links the summary cites, in order.'),
  })
  .meta({ id: 'HubNeedsYouContext', description: 'Context added to a delegated item.' });
/** Gathered context value. */
export type HubNeedsYouContext = z.infer<typeof HubNeedsYouContext>;

/** A file or link a person can open while they decide. */
export const HubNeedsYouResource = z
  .object({
    id: AttachmentId.describe('The attachment. Read it as a Library item of kind `attachment`.'),
    organizationId: OrganizationId.describe('The workspace the resource belongs to.'),
    kind: AttachmentKind.describe('Whether it is a file, a link, an email or a calendar event.'),
    title: z.string().describe('What the resource is called.'),
  })
  .meta({ id: 'HubNeedsYouResource', description: 'A file or link on the Task being decided.' });

/** A page the Task's description or its comments link to. */
export const HubNeedsYouPage = z
  .object({
    id: ExternalResourceId.describe(
      'The page. Read it as a Library item of kind `external_resource`.',
    ),
    organizationId: OrganizationId.describe('The workspace the page belongs to.'),
    title: z
      .string()
      .describe('The page’s fetched title, or the link text while it is being fetched.'),
    url: z.string().describe('Where the page lives.'),
  })
  .meta({ id: 'HubNeedsYouPage', description: 'A page linked from the Task being decided.' });

/** What every item the caller can defer or delegate carries besides the item itself. */
const decidingMaterial = {
  resources: z
    .array(HubNeedsYouResource)
    .describe(
      'Files and links attached to the Task or sent with its comments, oldest first. Attach one to the Task to add it here. Empty when the item has no Task.',
    ),
  pages: z
    .array(HubNeedsYouPage)
    .default([])
    .describe(
      'Pages the Task’s description or its comments link to, in the order they appear, without the ones already attached. Empty when the item has no Task.',
    ),
  context: HubNeedsYouContext.nullable().describe(
    'Context that arrived after the caller delegated this item, or null.',
  ),
  contextUnavailable: z
    .boolean()
    .describe('True when the caller asked for context and it could not be gathered in time.'),
  deferCount: z
    .number()
    .int()
    .nonnegative()
    .optional()
    .describe('How many times the caller has deferred this item so far.'),
};

/** A proposal group waiting for Approve or Reject. */
export const HubNeedsYouDecision = HubDecisionOut.extend({
  kind: z.literal('decision').describe('An agent proposal to approve or reject.'),
  ...decidingMaterial,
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
    ...decidingMaterial,
  })
  .meta({ id: 'HubNeedsYouQuestion', description: 'A pending agent question in Needs you.' });

/** Work an agent finished and handed back for a person to check. */
export const HubNeedsYouReview = z
  .object({
    kind: z.literal('review').describe('Agent work submitted as `needs_review`, to check.'),
    claimId: z
      .string()
      .describe(
        'The work-queue claim the agent closed; accept it through `POST /v1/hub/needs-you/acceptances`, or send it back through `answers`.',
      ),
    organizationId: OrganizationId.describe('The workspace the Task belongs to.'),
    agent: HubDecisionAgent,
    task: HubDecisionTask,
    requestedAt: z.string().describe('ISO-8601 instant the agent submitted the work.'),
    summary: z
      .string()
      .nullable()
      .describe("The agent's summary of what it did, also posted as a comment on the Task."),
    ...decidingMaterial,
  })
  .meta({ id: 'HubNeedsYouReview', description: 'Agent work waiting for review in Needs you.' });

/** Work an agent stopped on, with the question that stopped it. */
export const HubNeedsYouBlocked = z
  .object({
    kind: z.literal('blocked').describe('A question from an agent that had to stop.'),
    claimId: z
      .string()
      .describe('The work-queue claim; answer through `POST /v1/hub/needs-you/answers`.'),
    organizationId: OrganizationId.describe('The workspace the Task belongs to.'),
    agent: HubDecisionAgent,
    task: HubDecisionTask,
    requestedAt: z.string().describe('ISO-8601 instant the agent stopped.'),
    reason: z.string().describe('What stopped the work, in the words of the agent.'),
    summary: z
      .string()
      .nullable()
      .describe('What the agent did before it stopped, also posted as a comment on the Task.'),
    ...decidingMaterial,
  })
  .meta({ id: 'HubNeedsYouBlocked', description: 'Work waiting for an answer in Needs you.' });

/** Another person asking the caller for context on something they have to decide. */
export const HubNeedsYouContextRequest = z
  .object({
    kind: z.literal('context_request').describe('A person asking the caller for context.'),
    requestId: z.string().describe('The request; answer through `POST /v1/hub/needs-you/context`.'),
    organizationId: OrganizationId.describe('The workspace both people belong to.'),
    agent: HubDecisionAgent.describe('The agent whose work the decision is about.'),
    from: z
      .object({
        actorId: ActorId.describe("The asking person's actor id."),
        name: z.string().describe('Who is asking.'),
      })
      .describe('The person who has to decide.'),
    requestedAt: z.string().describe('ISO-8601 instant the caller was asked.'),
    title: z.string().describe('What the decision is about.'),
    detail: z.string().describe('What is being decided, as Markdown.'),
    note: z.string().nullable().describe('What the person asked for in their own words, or null.'),
    deferCount: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe('How many times the caller has deferred this request so far.'),
  })
  .meta({
    id: 'HubNeedsYouContextRequest',
    description: 'A request for context. Answering it does not decide the item.',
  });

/** One thing waiting on the caller. */
export const HubNeedsYouItem = z
  .discriminatedUnion('kind', [
    HubNeedsYouDecision,
    HubNeedsYouQuestion,
    HubNeedsYouReview,
    HubNeedsYouBlocked,
    HubNeedsYouContextRequest,
  ])
  .meta({
    id: 'HubNeedsYouItem',
    description:
      'A decision, question, review, stopped work, or context request waiting on the caller.',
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

const DecisionRef = z.object({
  kind: z.literal('decision'),
  sessionId: AgentSessionId.describe('The session that proposed the group.'),
  proposalGroupId: z.string().min(1).describe('The proposal group.'),
});
const QuestionRef = z.object({
  kind: z.literal('question'),
  elicitationId: z.string().min(1).describe("The question's id."),
});
const ReviewRef = z.object({
  kind: z.literal('review'),
  claimId: z.string().min(1).describe('The work-queue claim under review.'),
});
const BlockedRef = z.object({
  kind: z.literal('blocked'),
  claimId: z.string().min(1).describe('The work-queue claim that stopped.'),
});
const ContextRequestRef = z.object({
  kind: z.literal('context_request'),
  requestId: z.string().min(1).describe('The context request.'),
});

/** Names one item in the caller's queue. */
export const HubNeedsYouRef = z
  .discriminatedUnion('kind', [DecisionRef, QuestionRef, ReviewRef, BlockedRef, ContextRequestRef])
  .meta({ id: 'HubNeedsYouRef', description: "One item in the caller's Needs you queue." });
/** Needs you reference value. */
export type HubNeedsYouRef = z.infer<typeof HubNeedsYouRef>;

/** Body for setting an item aside until a time. */
export const HubNeedsYouDeferIn = z
  .object({
    item: HubNeedsYouRef,
    until: z.iso
      .datetime({ offset: true })
      .describe('When the item returns. In the future, and before a question expires.'),
    reason: DeferralReason.optional().describe(
      'Why the item is being deferred again; required from the third deferral of the same item.',
    ),
  })
  .meta({ id: 'HubNeedsYouDeferIn', description: 'Set an item aside until a time.' });

/** Outcome of deferring a Needs you item, including pushback friction level. */
export const HubNeedsYouDeferOut = z
  .object({
    deferCount: z
      .number()
      .int()
      .positive()
      .describe('Total times the caller has deferred this item, including this deferral.'),
    friction: z.object({
      level: z.enum(['none', 'warn', 'reason_required']),
      itemDeferrals: z
        .number()
        .int()
        .positive()
        .describe('Total deferrals for this item, including this deferral.'),
      recentDecisionDeferrals: z
        .number()
        .int()
        .positive()
        .describe(
          'Distinct Needs you items deferred in the last 24 hours, including this deferral.',
        ),
    }),
  })
  .meta({
    id: 'HubNeedsYouDeferOut',
    description: 'Deferral count and pushback friction level for a Needs you deferral.',
  });
/** Outcome of deferring a Needs you item. */
export type HubNeedsYouDeferOut = z.infer<typeof HubNeedsYouDeferOut>;

/** Body for asking someone to gather context first. */
export const HubNeedsYouDelegateIn = z
  .object({
    item: z.discriminatedUnion('kind', [DecisionRef, QuestionRef, ReviewRef, BlockedRef]),
    to: z
      .discriminatedUnion('kind', [
        z.object({ kind: z.literal('athena') }),
        z.object({
          kind: z.literal('member'),
          actorId: ActorId.describe("A person in the item's workspace."),
        }),
      ])
      .describe("The caller's Athena, or a person in the item's workspace."),
    note: z.string().trim().min(1).max(2000).optional().describe('What the caller wants to know.'),
  })
  .meta({ id: 'HubNeedsYouDelegateIn', description: 'Ask for context before deciding.' });
/** Delegation body value. */
export type HubNeedsYouDelegateIn = z.infer<typeof HubNeedsYouDelegateIn>;

/** Body for bringing a deferred or delegated item back now. */
export const HubNeedsYouResumeIn = z
  .object({ item: HubNeedsYouRef })
  .meta({ id: 'HubNeedsYouResumeIn', description: 'Bring an item back now.' });

/** Body for answering an agent that had to stop, or sending its work back with changes. */
export const HubNeedsYouAnswerIn = z
  .object({
    claimId: z.string().min(1).describe('The claim being answered.'),
    answer: z
      .string()
      .trim()
      .min(1)
      .max(10_000)
      .describe('The answer, or the changes wanted, as Markdown.'),
  })
  .meta({ id: 'HubNeedsYouAnswerIn', description: 'An answer that puts the Task back to work.' });

/** Body for accepting work an agent submitted for review. */
export const HubNeedsYouAcceptIn = z
  .object({ claimId: z.string().min(1).describe('The claim being accepted.') })
  .meta({ id: 'HubNeedsYouAcceptIn', description: 'Accepts the work and completes its Task.' });

/** Body for answering another person's request for context. */
export const HubNeedsYouContextIn = z
  .object({
    requestId: z.string().min(1).describe('The request being answered.'),
    summary: z.string().trim().min(1).max(10_000).describe('The context, as Markdown.'),
  })
  .meta({ id: 'HubNeedsYouContextIn', description: 'Context for the person who asked.' });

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

/** A Task an agent holds from the work queue right now. */
export const HubClaimedWorkOut = z
  .object({
    claimId: z.string().describe('The live work-queue claim.'),
    organizationId: OrganizationId.describe('The workspace the Task belongs to.'),
    agent: HubDecisionAgent.describe('The client that took the Task, such as `Claude Code`.'),
    task: HubDecisionTask,
    claimedAt: z.string().describe('ISO-8601 instant the agent took the Task.'),
    lastActivityAt: z.string().describe('ISO-8601 instant the agent last used the claim.'),
  })
  .meta({ id: 'HubClaimedWorkOut', description: 'A Task an agent holds from the work queue.' });
/** Claimed work value. */
export type HubClaimedWorkOut = z.infer<typeof HubClaimedWorkOut>;

/** The agents working for the caller right now. */
export const HubWorkingOut = z
  .object({
    items: z
      .array(HubAgentWorkOut)
      .describe('Working sessions, most recently active first, at most `limit` of them.'),
    total: z.number().int().nonnegative().describe('How many sessions are working in all.'),
    claims: z
      .array(HubClaimedWorkOut)
      .optional()
      .describe(
        'Tasks agents hold from the work queue, most recently active first, at most `limit` of them. `total` does not count these.',
      ),
    latticeQueued: z
      .number()
      .int()
      .nonnegative()
      .optional()
      .describe(
        "Tasks labeled `lattice` waiting for a free slot on the caller's Lattice machines.",
      ),
    latticeRestsUntil: z.iso
      .datetime()
      .nullish()
      .describe(
        "When the caller's Lattice machine is next sent work, after its last three runs failed. Null when it is not resting.",
      ),
  })
  .meta({ id: 'HubWorkingOut', description: 'Agents working across the caller’s workspaces.' });
/** Working agents value. */
export type HubWorkingOut = z.infer<typeof HubWorkingOut>;
