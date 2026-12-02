/**
 * `@docket/db` — External connector sync, agent session lifecycle, execution,
 * approval policy, and MCP logging enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/** Whether a Task is Docket-native or linked from an external integration. */
export const provenanceSource = pgEnum('provenance_source', ['native', 'linked']);

/** Integration sync depth: one-time import vs read-only mirror. */
export const syncMode = pgEnum('sync_mode', ['import', 'mirror']);

/** How an `externalActor` row was resolved to a Docket `actor` (null = unmatched). */
export const externalActorMatch = pgEnum('external_actor_match', ['email', 'manual']);

/** Lifecycle status of one connector sync run (a single `importWork` pass). */
export const syncRunStatus = pgEnum('sync_run_status', ['running', 'succeeded', 'failed']);

/** What triggered a sync run: a user action or the background scheduler. */
export const syncTrigger = pgEnum('sync_trigger', ['manual', 'scheduled']);

/**
 * What a sync run did: the task-mirror pass (`task_sync`), the email-to-task ingest
 * (`email_ingest`), or the Notion mirror (`notion_mirror`) that projects Docket entities into
 * Docket-designed Notion databases and reads edits back. All run on the same leased spine and
 * write the same `sync_run` history; the purpose keeps their runs distinguishable in the UI and
 * in scheduling logic.
 *
 * @remarks
 * `notion_mirror` and `activity_pull` are each an `ALTER TYPE … ADD VALUE` on an existing enum,
 * which PostgreSQL requires to COMMIT before the value can be used — see `ENUM_PREFLIGHT` in
 * `../migrate.ts` for the pre-commit that makes that safe under Drizzle's single-transaction
 * migrator, and note that their migration statements must therefore carry `IF NOT EXISTS`.
 *
 * `activity_pull` is the poll counterpart to webhook ingestion: going and asking a provider what
 * the person did, for sources that expose no webhook at all. It is deliberately its own purpose
 * rather than folded into `task_sync`, because the two want different cadences and because a
 * failure to refresh someone's activity feed is a different operational story from a failure to
 * mirror their work items.
 */
export const syncRunPurpose = pgEnum('sync_run_purpose', [
  'task_sync',
  'email_ingest',
  'notion_mirror',
  'activity_pull',
]);

/**
 * Integration pattern: replace (migration), complement (connector), or an installed
 * app-actor front door (agent) — e.g. Linear's Agent platform, which authenticates as a
 * workspace-level `actor=app` grant rather than proxying a connecting user's own OAuth token,
 * and carries no `syncMode`/`writeBack` semantics.
 */
export const integrationPattern = pgEnum('integration_pattern', [
  'migration',
  'connector',
  'agent',
]);

/** What an integration contributes: work, context, signal, time, or code. */
export const integrationRole = pgEnum('integration_role', [
  'work',
  'context',
  'signal',
  'time',
  'code',
]);

/**
 * Integration connection health.
 *
 * @remarks
 * `pending` is the initial state on create: the integration exists but its credential has
 * NOT yet been validated by a real `connector.connect()`, so it must never be shown as
 * connected. Only a successful connect/sync may promote it to `connected`; any failed
 * connect, sync, or token refresh demotes it to `error`. This separation is the spine of the
 * "never report success when nothing happened" invariant.
 */
export const integrationStatus = pgEnum('integration_status', [
  'pending',
  'connected',
  'error',
  'disconnected',
]);

/** What triggered an Agent Session. */
export const sessionTrigger = pgEnum('session_trigger', ['assignment', 'delegation', 'mention']);

/** The two framings of one session substrate: conversational thread vs. episodic job. */
export const sessionKind = pgEnum('session_kind', ['chat', 'job']);

/** The runtime identity that executes a durable agent session. */
export const agentSessionExecutorKind = pgEnum('agent_session_executor_kind', [
  'athena',
  'registered_agent',
]);

/** Agent Session lifecycle status. */
export const sessionStatus = pgEnum('session_status', [
  'pending',
  'running',
  'awaiting_input',
  'awaiting_approval',
  'completed',
  'failed',
  'canceled',
]);

/** Lifecycle of one durable Cloudflare-orchestrated session run generation. */
export const agentSessionRunStatus = pgEnum('agent_session_run_status', [
  'queued',
  'running',
  'waiting',
  'completed',
  'failed',
  'canceled',
]);

/** The visible Activity-stream entry types emitted by an agent. */
export const sessionActivityType = pgEnum('session_activity_type', [
  'thought',
  'action',
  'response',
  'elicitation',
  'error',
]);

/** Per-agent/per-assignment approval policy (the Docket-owned approval boundary). */
export const approvalPolicy = pgEnum('approval_policy', [
  'suggest',
  'act_with_approval',
  'autonomous',
]);

/** One dispatched unit of agent work inside a durable agent session. */
export const agentExecutionStatus = pgEnum('agent_execution_status', [
  'queued',
  'running',
  'tool_wait',
  'awaiting_human',
  'completed',
  'failed',
  'canceled',
]);

/**
 * RFC 5424 severity levels, as MCP's `logging/setLevel` and `notifications/message` use them.
 *
 * @remarks
 * Ordered least→most severe so a stored session level can be compared by index: a session set to
 * `warning` receives `warning` and everything after it, and nothing before.
 */
export const logLevel = pgEnum('log_level', [
  'debug',
  'info',
  'notice',
  'warning',
  'error',
  'critical',
  'alert',
  'emergency',
]);
