/**
 * `@docket/db` — agent registry, session lifecycle, activity stream, conversation segments,
 * and external session link tables.
 *
 * @remarks
 * Extracted from `schema/agents.ts`: holds the leaf agent/session substrate that execution
 * runs, assignments, transcripts, and Lattice delegations build upon.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import {
  agentSessionExecutorKind,
  approvalPolicy,
  approvalStatus,
  sessionActivityType,
  sessionKind,
  sessionStatus,
  sessionTrigger,
} from '../../enums';
import { genId } from '../../id';
import type { AgentConnection, ApprovalRouting, SessionActivityBody } from '../../types';
import { user } from '../auth';
import { actor, auditColumns, organization } from '../identity';
import { task } from '../work';

/**
 * How a session is tied to the work model, as a database-enforced claim.
 *
 * @remarks
 * `'task'` asserts the session is doing tracked work and therefore MUST carry `task_id`;
 * `'conversation'` asserts it is Athena talking, which does no work of its own and therefore
 * must be a `chat`. The pair is checked by `agent_session_work_linkage_check`, so "any work
 * that is done must have a task created for it" is a constraint rather than a habit.
 *
 * `'unclassified'` exists ONLY for rows written before that constraint shipped. It is the
 * column default purely so adding the constraint could not reject existing production rows;
 * no dispatcher path writes it, and {@link agentSession}'s own tests assert that.
 */
export type AgentSessionWorkLinkage = 'task' | 'conversation' | 'observation' | 'unclassified';

/** Delivery lifecycle for an external agent session's activity projection. */
export type ExternalAgentRelayStatus = 'pending' | 'ready' | 'retrying' | 'errored';

/** Compute boundary selected for one Athena session. */
export type AgentSessionExecutionSurface = 'docket' | 'lattice';

/** An org-registered agent: the persistent wrapper around an ephemeral external runtime. */
export const agent = pgTable(
  'agent',
  {
    ...auditColumns(),
    actorId: text('actor_id')
      .notNull()
      .references(() => actor.id, { onDelete: 'cascade' }),
    connection: jsonb('connection').$type<AgentConnection>(),
    approvalPolicy: approvalPolicy('approval_policy').notNull().default('act_with_approval'),
    accountableOwnerId: text('accountable_owner_id').references(() => actor.id, {
      onDelete: 'set null',
    }),
    guidance: text('guidance'),
    approvalRouting: jsonb('approval_routing').$type<ApprovalRouting>(),
  },
  (t) => [uniqueIndex('agent_actor_uq').on(t.actorId)],
);

/** The lifecycle of one agent task; Docket hosts the session state + visible stream. */
export const agentSession = pgTable(
  'agent_session',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    /** Legacy tenant attribution for registered agents; Athena may have no workspace at all. */
    organizationId: text('organization_id').references(() => organization.id, {
      onDelete: 'cascade',
    }),
    /** Optional workspace in which the user-owned Athena executor is currently operating. */
    contextOrganizationId: text('context_organization_id').references(() => organization.id, {
      onDelete: 'set null',
    }),
    executorKind: agentSessionExecutorKind('executor_kind').notNull().default('registered_agent'),
    ownerUserId: text('owner_user_id').references(() => user.id, { onDelete: 'cascade' }),
    agentId: text('agent_id').references(() => agent.id, { onDelete: 'cascade' }),
    taskId: text('task_id').references(() => task.id, { onDelete: 'set null' }),
    trigger: sessionTrigger('trigger').notNull(),
    /**
     * Which framing of the one session substrate this is: the org's persistent
     * conversational `chat` thread, or an episodic delegated `job` (the default).
     * One open `chat` session per org+agent is enforced at the service layer.
     */
    kind: sessionKind('kind').notNull().default('job'),
    /** `lattice` forbids cloud fallback for every model turn in this session. */
    executionSurface: text('execution_surface')
      .$type<AgentSessionExecutionSurface>()
      .notNull()
      .default('docket'),
    status: sessionStatus('status').notNull().default('pending'),
    initiatorId: text('initiator_id').references(() => actor.id, { onDelete: 'set null' }),
    externalRunRef: text('external_run_ref'),
    /**
     * The session that spawned this one.
     *
     * @remarks
     * Athena is a singular agent that spawns agents for specific tasks. This edge is what makes
     * that literal: it is how an interrupt reaches the work she dispatched (cancel walks the
     * tree), how the activity surface groups spawned work under the request that caused it, and
     * how a milestone reports its lineage. Without it, a spawned agent is unreachable from the
     * dispatcher and keeps running after the human said stop.
     */
    parentSessionId: text('parent_session_id').references((): AnyPgColumn => agentSession.id, {
      onDelete: 'cascade',
    }),
    /**
     * The specific task this agent was spawned for, in the words a person will read.
     *
     * @remarks
     * Deliberately not a generated label: a spawned agent is presented as "Athena, working on
     * <this>", never as a separate assistant with a name of its own.
     */
    spawnLabel: text('spawn_label'),
    /**
     * What this session is doing right now, in one human-readable line.
     *
     * @remarks
     * A lifecycle status answers "is it running"; this answers "what is it doing", which is the
     * question a person actually asks. Persisted rather than derived so it survives a reload and
     * so a surface that polls sees the same label the stream does.
     */
    currentStep: text('current_step'),
    /** When {@link agentSession.currentStep} last changed. */
    currentStepAt: timestamp('current_step_at'),
    /**
     * When an interrupt reached this session.
     *
     * @remarks
     * Distinct from `endedAt`: this is the instant the human said stop, and it is the watermark
     * every "did anything keep writing after the interrupt" check compares against. Set on the
     * interrupted session AND on every session beneath it.
     */
    interruptedAt: timestamp('interrupted_at'),
    /** Database-enforced claim about how this session is tied to the work model. */
    workLinkage: text('work_linkage')
      .$type<AgentSessionWorkLinkage>()
      .notNull()
      .default('unclassified'),
    startedAt: timestamp('started_at'),
    endedAt: timestamp('ended_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('agent_session_org_idx').on(t.organizationId),
    index('agent_session_parent_idx').on(t.parentSessionId),
    check(
      'agent_session_work_linkage_check',
      sql`(${t.workLinkage} = 'task' AND ${t.taskId} IS NOT NULL)
        OR (${t.workLinkage} = 'conversation' AND ${t.kind} = 'chat') OR (${t.workLinkage} = 'observation' AND ${t.kind} = 'job' AND (${t.externalRunRef} LIKE 'notification-triage:%' OR ${t.externalRunRef} LIKE 'athena-mail:%'))
        OR ${t.workLinkage} = 'unclassified'`,
    ),
    check(
      'agent_session_execution_surface_check',
      sql`${t.executionSurface} in ('docket','lattice')`,
    ),
    check(
      'agent_session_no_self_parent_check',
      sql`${t.parentSessionId} IS NULL OR ${t.parentSessionId} <> ${t.id}`,
    ),
    index('agent_session_owner_idx').on(t.ownerUserId, t.createdAt),
    index('agent_session_context_org_idx').on(t.contextOrganizationId, t.createdAt),
    index('agent_session_agent_idx').on(t.agentId),
    index('agent_session_live_task_idx')
      .on(t.taskId, t.createdAt)
      .where(
        sql`${t.taskId} IS NOT NULL AND ${t.status} IN ('pending', 'running', 'awaiting_input', 'awaiting_approval', 'failed')`,
      ),
    uniqueIndex('agent_session_id_owner_uq').on(t.id, t.ownerUserId),
    uniqueIndex('agent_session_id_org_uq').on(t.id, t.organizationId),
    unique('agent_session_id_owner_context_org_uq').on(
      t.id,
      t.ownerUserId,
      t.contextOrganizationId,
    ),
    check(
      'agent_session_executor_shape_check',
      sql`(
        ${t.executorKind} = 'athena'
        AND ${t.ownerUserId} IS NOT NULL
        AND ${t.organizationId} IS NULL
        AND ${t.agentId} IS NULL
      ) OR (
        ${t.executorKind} = 'registered_agent'
        AND ${t.ownerUserId} IS NULL
        AND ${t.contextOrganizationId} IS NULL
        AND ${t.organizationId} IS NOT NULL
        AND ${t.agentId} IS NOT NULL
      )`,
    ),
    // Idempotency for event-triggered (proactive) sessions: `external_run_ref` is set to
    // `observation:<id>`, so re-processing the same observation can't spawn a duplicate run.
    uniqueIndex('agent_session_external_run_uq')
      .on(t.externalRunRef)
      .where(sql`${t.externalRunRef} is not null`),
  ],
);

/** One entry in a session's visible Activity stream; `action` rows carry an approval status. */
export const sessionActivity = pgTable(
  'session_activity',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSession.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id').references(() => organization.id, {
      onDelete: 'cascade',
    }),
    type: sessionActivityType('type').notNull(),
    body: jsonb('body').$type<SessionActivityBody>().notNull().default({}),
    approvalStatus: approvalStatus('approval_status'),
    /**
     * Batch handle for gated actions: every proposal emitted in one assistant turn
     * shares a group id, so "Create 40 tasks from this import" is reviewable and
     * approvable as one unit (approve all / subset). Null on non-proposal rows.
     */
    proposalGroupId: text('proposal_group_id'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    /**
     * Last-modified stamp, distinct from `createdAt`.
     *
     * @remarks
     * Most activity rows are write-once, but `executeApprovedActions` updates an existing
     * `action` row's `approvalStatus`/`body` in place on approve/reject rather than inserting a
     * new row — so a relay or consumer watermarking "what's new" purely off `createdAt` would
     * silently miss that transition. This column lets any such consumer cursor correctly.
     */
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('session_activity_session_idx').on(t.sessionId, t.createdAt),
    index('session_activity_proposal_group_idx').on(t.sessionId, t.proposalGroupId),
    unique('session_activity_id_session_uq').on(t.id, t.sessionId),
  ],
);

/**
 * One automatically derived topic span of a user's single infinite Athena conversation.
 *
 * @remarks
 * There is one conversation per person and it never ends, so the only way to browse it is by
 * topic — and the only acceptable way to get topics is to derive them, because asking the user
 * to press "new topic" is the chore this product exists to delete. Rows here are therefore a
 * *cache of a derivation*, not user data: they are recomputed from `session_activity` and can
 * be dropped and rebuilt at any time without losing anything a person wrote.
 *
 * `revision` is what makes recomputation safe under concurrency: a rebuild writes a new
 * revision and deletes the older one, so a reader never sees half of two segmentations.
 */
export const athenaConversationSegment = pgTable(
  'athena_conversation_segment',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSession.id, { onDelete: 'cascade' }),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Which recomputation produced this row; the highest revision is the live one. */
    revision: integer('revision').notNull().default(1),
    /** Position of this span in the conversation, oldest first. */
    ordinal: integer('ordinal').notNull(),
    /** Derived name, taken from what the person asked when the topic opened. */
    title: text('title').notNull(),
    /** The terms that distinguish this span from the rest of the conversation. */
    keywords: text('keywords')
      .array()
      .notNull()
      .default(sql`'{}'`),
    /** First activity in the span. */
    startActivityId: text('start_activity_id').notNull(),
    /** Last activity in the span. */
    endActivityId: text('end_activity_id').notNull(),
    /** When the span opened. */
    startedAt: timestamp('started_at').notNull(),
    /** When the span last had activity. */
    endedAt: timestamp('ended_at').notNull(),
    /** How many visible activities the span covers. */
    messageCount: integer('message_count').notNull(),
    /** How sharp the topic change at this span's start was, 0–1 scaled to hundredths. */
    boundaryScore: integer('boundary_score').notNull().default(0),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('athena_conversation_segment_position_uq').on(t.sessionId, t.revision, t.ordinal),
    index('athena_conversation_segment_owner_idx').on(t.ownerUserId, t.startedAt),
    index('athena_conversation_segment_session_idx').on(t.sessionId, t.revision),
    foreignKey({
      columns: [t.sessionId, t.ownerUserId],
      foreignColumns: [agentSession.id, agentSession.ownerUserId],
      name: 'athena_conversation_segment_owner_fk',
    }).onDelete('cascade'),
    check('athena_conversation_segment_span_check', sql`${t.messageCount} > 0`),
    check('athena_conversation_segment_order_check', sql`${t.ordinal} >= 0 AND ${t.revision} >= 1`),
  ],
);

/**
 * Per-provider bookkeeping for one agent session that also lives as a native session on an
 * external "front door" (one row per session, one provider today: Linear's Agent platform).
 *
 * @remarks
 * `agent_session.externalRunRef` stays a single opaque idempotency string (its one job); the
 * richer per-provider fields a relay actually needs — the workspace id for outbound GraphQL
 * calls, the originating issue, and the outbound-sync watermark — live here instead, adjacent
 * to `agent_session` the same way `agentSessionTranscript` is, never woven into the
 * core row or the event substrate.
 */
export const agentSessionExternalLink = pgTable(
  'agent_session_external_link',
  {
    sessionId: text('session_id')
      .primaryKey()
      .references(() => agentSession.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    /** The external front-door provider this session is mirrored to. */
    provider: text('provider').notNull(),
    /** The provider's own session or thread id. */
    externalSessionId: text('external_session_id').notNull(),
    /** The provider workspace or installation used to route outbound calls. */
    externalWorkspaceId: text('external_workspace_id').notNull(),
    /** The issue, pull request, or other work item the session was opened on, if any. */
    externalWorkItemId: text('external_work_item_id'),
    /**
     * Outbound-relay watermark, part 1 of 2: the `session_activity.id` of the last row this
     * relay pass successfully pushed (or deliberately skipped — see
     * {@link agentSessionExternalLink.lastRelayedActivityUpdatedAt}) to the provider.
     *
     * @remarks
     * `id` alone is NOT a sufficient "what's new" cursor: `session_activity.updatedAt` exists
     * specifically because `executeApprovedActions` updates an existing `action` row in place
     * (its `approvalStatus`/`body`) rather than inserting a new one, so an `id > watermark`
     * query would silently miss that transition forever. This column is paired with
     * {@link agentSessionExternalLink.lastRelayedActivityUpdatedAt} into a single keyset-
     * pagination cursor — `(updatedAt, id) > (watermarkUpdatedAt, watermarkId)` — so the relay
     * catches both newly-inserted rows AND rows whose `updatedAt` was bumped by an in-place
     * update, without ever re-relaying (and duplicating in the Linear thread) a row already
     * seen at that exact `updatedAt`. See `lib/external-agent-relay.ts` for the query and the
     * full reasoning.
     */
    lastRelayedActivityId: text('last_relayed_activity_id'),
    /**
     * Outbound-relay watermark, part 2 of 2: the `session_activity.updatedAt` of the row
     * {@link agentSessionExternalLink.lastRelayedActivityId} refers to — the timestamp half of
     * the compound cursor described there. Null exactly when `lastRelayedActivityId` is (no
     * relay pass has run yet for this session).
     */
    lastRelayedActivityUpdatedAt: timestamp('last_relayed_activity_updated_at'),
    /** Current delivery state for the independent provider relay. */
    relayStatus: text('relay_status')
      .$type<ExternalAgentRelayStatus>()
      .notNull()
      .default('pending'),
    /** Consecutive provider delivery failures since the last successful pass. */
    relayAttempts: integer('relay_attempts').notNull().default(0),
    /** Earliest time the relay may retry after a provider failure. */
    nextRelayAt: timestamp('next_relay_at'),
    /** Application-owned diagnostic from the last relay failure. */
    lastRelayError: text('last_relay_error'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('agent_session_external_link_provider_session_uq').on(
      t.provider,
      t.externalWorkspaceId,
      t.externalSessionId,
    ),
    index('agent_session_external_link_relay_due_idx').on(t.relayStatus, t.nextRelayAt),
    check(
      'agent_session_external_link_relay_status_check',
      sql`${t.relayStatus} in ('pending', 'ready', 'retrying', 'errored')`,
    ),
    check('agent_session_external_link_relay_attempts_check', sql`${t.relayAttempts} >= 0`),
  ],
);
