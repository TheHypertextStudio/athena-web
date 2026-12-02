/**
 * `@docket/db` — agents schema island barrel (data-model §7).
 *
 * @remarks
 * Preserves every table and type export from `./agents/*` plus the adjacent
 * `agentSessionTranscript` export without altering caller imports.
 */
export {
  agent,
  agentSession,
  agentSessionExternalLink,
  athenaConversationSegment,
  sessionActivity,
} from './agents/sessions';
export type {
  AgentSessionExecutionSurface,
  AgentSessionWorkLinkage,
  ExternalAgentRelayStatus,
} from './agents/sessions';

export { agentSessionDispatch, agentSessionRun, executionRequestNonce } from './agents/execution';
export type {
  AgentRunDispatchOrigin,
  AgentSessionDispatchAction,
  AgentSessionDispatchStatus,
  ExecutionRequestDirection,
} from './agents/execution';

export {
  athenaAssignment,
  athenaTrigger,
  personalMcpConnection,
  personalMcpCredential,
} from './agents/assignments';

export {
  agentDelegation,
  latticeAuthorizationAttempt,
  latticeConnection,
  latticeCredential,
} from './agents/lattice';
export type {
  AgentDelegationStatus,
  AgentDelegationTerminalOutcome,
  LatticeAuthorizationAttemptStatus,
} from './agents/lattice';

/**
 * The durable provider transcript of one agent session (one row per session).
 *
 * @remarks
 * The exact `TurnMessage[]` conversation the runtime resumes from — rewritten per
 * turn inside the same transaction as the turn's activity rows so the two can never
 * disagree. This is what lets a session survive an approval that takes days and a
 * server restart: re-entry rebuilds the provider conversation purely from this row.
 * Adjacent to `agent_session` (the agent island), never woven into the event
 * substrate.
 */
export { agentSessionTranscript } from './agent-transcript';
