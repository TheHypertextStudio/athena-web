/**
 * `@docket/api` — approval decision settlement and loop/action resumption helpers.
 */
import { agentSession, db, sessionActivity } from '@docket/db';
import type { SessionApprovalDecision } from '@docket/athena/agent-contract';
import { and, desc, eq } from 'drizzle-orm';

import { ConflictError, NotFoundError } from '../../error';
import { decideActivity, decideProposalGroup } from '../../routes/agent-session-approval';
import type { SessionRow } from '../../routes/agent-session-helpers';
import { finalStatus } from '../approval-outcome';
import { loadTranscript } from '../transcript';
import { executeApprovedGeneration } from './action-execution';
import { driveSessionWithAdmission } from './session-driver';
import type { LoopDeps } from './types';

/** Parameters for deciding a proposal group and resuming execution. */
export interface ApproveGroupParams {
  readonly orgId: string;
  readonly approverActorId: string | null;
  readonly sessionId: string;
  readonly proposalGroupId: string;
  readonly decision: 'approve' | 'reject';
  readonly activityIds?: readonly string[] | undefined;
  readonly deps?: LoopDeps | undefined;
}

/** Parameters for deciding a single proposed action and resuming execution. */
export interface ApproveActivityParams {
  readonly orgId: string;
  readonly approverActorId: string | null;
  readonly sessionId: string;
  readonly activityId: string;
  readonly decision: SessionApprovalDecision;
  readonly deps?: LoopDeps | undefined;
}

/** Whether an activity decision was already durably approved but has not reached dispatch. */
async function isRetryableActivityApproval(
  sessionId: string,
  activityId: string,
): Promise<boolean> {
  const [activity] = await db
    .select({ approvalStatus: sessionActivity.approvalStatus, type: sessionActivity.type })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.id, activityId), eq(sessionActivity.sessionId, sessionId)))
    .limit(1);
  return activity?.type === 'action' && activity.approvalStatus === 'approved';
}

/** Whether the selected proposal group is wholly in the retryable approved-before-dispatch state. */
async function isRetryableGroupApproval(
  sessionId: string,
  proposalGroupId: string,
  activityIds?: readonly string[],
): Promise<boolean> {
  const members = await db
    .select({ id: sessionActivity.id, approvalStatus: sessionActivity.approvalStatus })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.proposalGroupId, proposalGroupId),
      ),
    );
  const wanted = activityIds ? new Set(activityIds) : null;
  const selected = wanted ? members.filter(({ id }) => wanted.has(id)) : members;
  return (
    selected.length > 0 && selected.every(({ approvalStatus }) => approvalStatus === 'approved')
  );
}

/** After an approval decision commits, either resume the conversational loop or run actions only. */
async function resumeOrExecuteAfterDecision(
  orgId: string,
  sessionId: string,
  deps: LoopDeps,
): Promise<SessionRow> {
  const rows = await db.select().from(agentSession).where(eq(agentSession.id, sessionId)).limit(1);
  /* v8 ignore next -- @preserve defensive: approval decision already 404'd unknown sessions */
  if (!rows[0]) throw new NotFoundError('Session not found');
  const resumeSession = (await finalStatus(sessionId)) === 'completed';
  // Only sessions the loop owns (a transcript exists) resume; a hand-created session
  // with no conversation state has nothing to continue.
  const transcript = await loadTranscript(db, sessionId);
  if (resumeSession && transcript.length > 0) {
    return driveSessionWithAdmission(orgId, sessionId, deps, {
      runnableStatuses: ['pending', 'running', 'awaiting_approval'],
    });
  }
  return executeApprovedGeneration(orgId, rows[0], resumeSession, deps);
}

/** Decide a whole proposal group (optionally a subset), execute what was approved, and resume. */
export async function approveGroupAndResumeSession(
  params: ApproveGroupParams,
): Promise<SessionRow> {
  const {
    orgId,
    approverActorId,
    sessionId,
    proposalGroupId,
    decision,
    activityIds,
    deps = {},
  } = params;
  const retryingApprovedGroup =
    decision === 'approve' &&
    (await isRetryableGroupApproval(sessionId, proposalGroupId, activityIds));
  if (!retryingApprovedGroup) {
    await decideProposalGroup(
      orgId,
      approverActorId,
      sessionId,
      proposalGroupId,
      decision,
      activityIds,
    );
  }
  return resumeOrExecuteAfterDecision(orgId, sessionId, deps);
}

/** Decide on a proposed action, execute whatever the decision unlocked, and resume. */
export async function approveAndResumeSession(params: ApproveActivityParams): Promise<SessionRow> {
  const { orgId, approverActorId, sessionId, activityId, decision, deps = {} } = params;
  const retryingApprovedActivity =
    decision.decision === 'approve' && (await isRetryableActivityApproval(sessionId, activityId));
  if (!retryingApprovedActivity) {
    await decideActivity(orgId, approverActorId, sessionId, activityId, decision);
  }
  return resumeOrExecuteAfterDecision(orgId, sessionId, deps);
}

/** Approve the latest proposed action through the durable approval and drive composition. */
export async function approveLatestAndResume(
  orgId: string,
  approverActorId: string | null,
  sessionId: string,
  deps: LoopDeps = {},
): Promise<SessionRow> {
  const [session] = await db
    .select({ status: agentSession.status })
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  if (!session) throw new NotFoundError('Session not found');
  if (session.status !== 'awaiting_approval') {
    throw new ConflictError('Session is not awaiting approval', 'already_answered');
  }
  const [proposedAction] = await db
    .select({ id: sessionActivity.id })
    .from(sessionActivity)
    .where(
      and(
        eq(sessionActivity.sessionId, sessionId),
        eq(sessionActivity.type, 'action'),
        eq(sessionActivity.approvalStatus, 'proposed'),
      ),
    )
    .orderBy(desc(sessionActivity.createdAt))
    .limit(1);
  const [approvedAction] = proposedAction
    ? []
    : await db
        .select({ id: sessionActivity.id })
        .from(sessionActivity)
        .where(
          and(
            eq(sessionActivity.sessionId, sessionId),
            eq(sessionActivity.type, 'action'),
            eq(sessionActivity.approvalStatus, 'approved'),
          ),
        )
        .orderBy(desc(sessionActivity.createdAt))
        .limit(1);
  const action = proposedAction ?? approvedAction;
  if (!action) throw new ConflictError('No proposed action awaiting approval', 'already_answered');
  return approveAndResumeSession({
    orgId,
    approverActorId,
    sessionId,
    activityId: action.id,
    decision: { decision: 'approve' },
    deps,
  });
}
