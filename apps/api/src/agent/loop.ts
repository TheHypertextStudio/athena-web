/**
 * `@docket/api` — the Athena agentic loop.
 *
 * @remarks
 * {@link driveSession} is **re-entrant**: every piece of state it needs lives in the
 * database (the `agent_session_transcript`, the `session_activity` rows, the session
 * status), so the first run, resume-after-approval (possibly days later),
 * resume-after-reply, and restart recovery are all the same code path.
 */
import type { SessionApprovalDecision } from '@docket/athena/agent-contract';

import type { SessionRow } from '../routes/agent-session-helpers';
import { approveAndResumeSession, approveGroupAndResumeSession } from './loop/approval-resume';
import type { LoopDeps } from './loop/types';

export type { GenerationEffectKind, LoopDeps } from './loop/types';
export { DEFAULT_ATHENA_CONCURRENCY } from './run-generation';
export {
  driveSession,
  driveClaimedGeneration,
  driveSessionAfterMessage,
  resumeSessionExecution,
} from './loop/session-driver';
export { executeApprovedActions } from './loop/action-execution';
export { approveLatestAndResume } from './loop/approval-resume';

/**
 * Decide a whole proposal group (optionally a subset), execute what was approved, and
 * resume the loop when the session came back to `running`.
 *
 * @remarks
 * The batch counterpart of {@link approveAndResume} — the "Approve all N" /
 * "Approve selected" surface behind the ghost system's group review.
 *
 * @param orgId - The active organization id.
 * @param approverActorId - The approver's actor id (audited).
 * @param sessionId - The session that owns the group.
 * @param proposalGroupId - The batch to decide.
 * @param decision - Approve or reject the batch.
 * @param activityIds - Optional subset; omitted decides the whole group.
 * @param deps - Injectable turn runtime (tests script it).
 * @returns the settled session row after any resume.
 */
export async function approveGroupAndResume(
  orgId: string,
  approverActorId: string | null,
  sessionId: string,
  proposalGroupId: string,
  decision: 'approve' | 'reject',
  activityIds?: readonly string[],
  deps: LoopDeps = {},
): Promise<SessionRow> {
  return approveGroupAndResumeSession({
    orgId,
    approverActorId,
    sessionId,
    proposalGroupId,
    decision,
    activityIds,
    deps,
  });
}

/**
 * Decide on a proposed action, execute whatever the decision unlocked, and resume the
 * loop when the session came back to `running`.
 *
 * @param orgId - The active organization id.
 * @param approverActorId - The approver's actor id (audited).
 * @param sessionId - The session that owns the activity.
 * @param activityId - The proposed action being decided.
 * @param decision - Approve/reject and its scope.
 * @param deps - Injectable turn runtime (tests script it).
 * @returns the settled session row after any resume.
 */
export async function approveAndResume(
  orgId: string,
  approverActorId: string | null,
  sessionId: string,
  activityId: string,
  decision: SessionApprovalDecision,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  return approveAndResumeSession({
    orgId,
    approverActorId,
    sessionId,
    activityId,
    decision,
    deps,
  });
}
