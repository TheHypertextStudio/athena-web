/**
 * The agent work queue behind `next_work` and `submit_work`.
 *
 * @remarks
 * An agent asks for the next task it may work on, holds a claim while it works, and submits an
 * outcome. Claims make the queue safe for several agents at once: the partial unique index on
 * `work_claim(task_id) where released_at is null` lets exactly one claimant hold a task, so a
 * racing claimant falls through to the next candidate. A claim with no activity for
 * {@link CLAIM_IDLE_MS} expires and the task returns to the pool.
 *
 * Claiming moves the task to its team's first started state and, for an agent principal,
 * delegates it to that agent. It never starts a Time Ledger record: a person's timer is theirs,
 * and an agent claiming work through a person's token must not move what Curfew sees as that
 * person's active work.
 */
import { comment, db, task, workClaim, type WorkClaimOutcome } from '@docket/db';
import { canActor } from '@docket/authz';
import { and, eq, isNull, lt } from 'drizzle-orm';
import { z } from 'zod';

import { claimDeliverables, indexDeliverables } from '../content/deliverables';
import type { ClaimedWork, NextWorkResult } from '../contracts/claimed-work';
import { NotFoundError, ValidationError } from '../error';
import { authoredContent } from '../lib/provenance/authored-content';
import { setTaskState } from '../lib/task-state';
import { teamWorkflows } from '../mcp/workflow-states';
import { buildTaskViewFilter } from '../routes/task-helpers';
import { enqueueSearchUpsert } from '../search/write-through';
import { completeTask } from './complete-task';
import { waitForTask } from './work-queue-blocker';
import { candidateTasks, type TaskRow } from './work-queue-candidates';
import { claimReplies } from './work-queue-handback';
import { lacksOnlyDescription, mayPickUp, pickupRule } from './work-queue-pickup';

/** A claim with no activity for this long expires and its task returns to the pool. */
export const CLAIM_IDLE_MS = 30 * 60 * 1000;
/** Who holds a claim: an actor, plus the client and session it worked through. */
export interface Claimant {
  readonly organizationId: string;
  readonly actorId: string;
  /** Whether the caller is an agent principal; only agents become the task's delegate. */
  readonly isAgent: boolean;
  readonly clientId: string | null;
  readonly clientName: string | null;
  readonly sessionKey: string | null;
}

/** Input to {@link nextWork}. */
export interface NextWorkInput {
  readonly claimant: Claimant;
  /** Capability labels this claimant can serve, such as `lattice`. */
  readonly capabilities?: readonly string[];
  readonly now?: Date;
}

/** The outcomes a claimant may submit; `expired` is the queue's own. */
export const SubmitOutcome = z.enum(['done', 'needs_review', 'blocked']);
/** One {@link SubmitOutcome}. */
export type SubmitOutcome = z.infer<typeof SubmitOutcome>;

/** Input to {@link submitWork}. */
export interface SubmitWorkInput {
  readonly claimant: Claimant;
  readonly taskId: string;
  readonly outcome: SubmitOutcome;
  /** What was done, posted on the task as a comment. */
  readonly summary: string;
  /** What stops the work, for `blocked`: a question for a person unless a task is named. */
  readonly blockerReason?: string | undefined;
  /** The task that has to finish first, for `blocked`. */
  readonly blockerTaskId?: string | undefined;
  /** Private deliverable drafts to attach to the summary comment. */
  readonly attachmentIds?: readonly string[] | undefined;
  readonly now?: Date;
}

/** `submit_work`'s answer. */
export const SubmitWorkResult = z.object({
  claimId: z.string(),
  taskId: z.string(),
  outcome: SubmitOutcome,
  commentId: z.string(),
  state: z.string(),
});
/** One {@link SubmitWorkResult}. */
export type SubmitWorkResult = z.infer<typeof SubmitWorkResult>;

type ClaimRow = typeof workClaim.$inferSelect;

/** The SQL that selects a claimant's own live claims. */
function claimantWhere(claimant: Claimant) {
  return and(
    eq(workClaim.organizationId, claimant.organizationId),
    eq(workClaim.claimantActorId, claimant.actorId),
    claimant.clientId === null
      ? isNull(workClaim.clientId)
      : eq(workClaim.clientId, claimant.clientId),
    claimant.sessionKey === null
      ? isNull(workClaim.sessionKey)
      : eq(workClaim.sessionKey, claimant.sessionKey),
    isNull(workClaim.releasedAt),
  );
}

/**
 * Release every live claim in the organization that has been idle past {@link CLAIM_IDLE_MS}.
 *
 * @param organizationId - The workspace to sweep.
 * @param now - The current instant.
 * @returns how many claims expired.
 */
export async function expireIdleClaims(organizationId: string, now: Date): Promise<number> {
  const cutoff = new Date(now.getTime() - CLAIM_IDLE_MS);
  const rows = await db
    .update(workClaim)
    .set({ releasedAt: now, outcome: 'expired' })
    .where(
      and(
        eq(workClaim.organizationId, organizationId),
        isNull(workClaim.releasedAt),
        lt(workClaim.lastActivityAt, cutoff),
      ),
    )
    .returning({ id: workClaim.id });
  return rows.length;
}

/** Whether a task is still open work. */
function isOpen(row: TaskRow): boolean {
  return row.archivedAt === null && row.completedAt === null && row.canceledAt === null;
}

/** Project a claim and its task into the public {@link ClaimedWork}. */
async function claimedWork(claim: ClaimRow, row: TaskRow, renewed: boolean): Promise<ClaimedWork> {
  return {
    claimId: claim.id,
    taskId: row.id,
    title: row.title,
    description: row.description ?? null,
    priority: row.priority,
    dueDate: row.dueDate?.toISOString() ?? null,
    claimedAt: claim.claimedAt.toISOString(),
    expiresAt: new Date(claim.lastActivityAt.getTime() + CLAIM_IDLE_MS).toISOString(),
    renewed,
    ...(await claimReplies(row.id)),
  };
}

/** Renew the claimant's live claim, or release it when its task has closed meanwhile. */
async function renewHeldClaim(claimant: Claimant, now: Date): Promise<ClaimedWork | null> {
  const [held] = await db.select().from(workClaim).where(claimantWhere(claimant)).limit(1);
  if (!held) return null;
  const [row] = await db.select().from(task).where(eq(task.id, held.taskId)).limit(1);
  if (!row || !isOpen(row)) {
    await db
      .update(workClaim)
      .set({ releasedAt: now, outcome: 'expired' })
      .where(eq(workClaim.id, held.id));
    return null;
  }
  const [renewed] = await db
    .update(workClaim)
    .set({ lastActivityAt: now })
    .where(eq(workClaim.id, held.id))
    .returning();
  /* v8 ignore next -- @preserve defensive: the row was just read */
  if (!renewed) return null;
  return claimedWork(renewed, row, true);
}

/** Insert a live claim; `null` when another claimant won the task first. */
async function insertClaim(claimant: Claimant, taskId: string, now: Date) {
  const [claim] = await db
    .insert(workClaim)
    .values({
      organizationId: claimant.organizationId,
      taskId,
      claimantActorId: claimant.actorId,
      clientId: claimant.clientId,
      clientName: claimant.clientName,
      sessionKey: claimant.sessionKey,
      claimedAt: now,
      lastActivityAt: now,
    })
    .onConflictDoNothing()
    .returning();
  return claim ?? null;
}

/** Mark a freshly claimed task as started and, for an agent, delegated to it. */
async function startClaimedTask(claimant: Claimant, row: TaskRow): Promise<TaskRow> {
  if (claimant.isAgent && row.delegateId === null) {
    await db.update(task).set({ delegateId: claimant.actorId }).where(eq(task.id, row.id));
  }
  const workflows = await teamWorkflows(claimant.organizationId, [row.teamId]);
  const states = workflows.get(row.teamId) ?? [];
  const currentType = states.find((state) => state.key === row.state)?.type;
  const started = states.find((state) => state.type === 'started')?.key;
  if (currentType === 'started' || !started) return row;
  const after = await setTaskState({
    organizationId: claimant.organizationId,
    taskId: row.id,
    state: started,
    actorId: claimant.actorId,
  });
  return after ?? row;
}

/**
 * Hand the claimant its next task, claiming it.
 *
 * @remarks
 * A claimant that already holds a live claim gets that claim back with its idle clock reset, so
 * calling `next_work` again is how a long-running agent keeps its hold. Otherwise the queue
 * offers open, unclaimed tasks that Athena is not already working on, whose blockers are all
 * closed, and that the workspace lets this caller pick up (see `work-queue-pickup.ts`), ordered by
 * priority, due date, then age. A task the caller cannot contribute to is skipped.
 *
 * @param input - The claimant, its declared capabilities, and the clock.
 * @returns the claimed work, or no work and how many tasks only lack a description.
 */
export async function nextWork(input: NextWorkInput): Promise<NextWorkResult> {
  const now = input.now ?? new Date();
  const { claimant } = input;
  await expireIdleClaims(claimant.organizationId, now);
  const held = await renewHeldClaim(claimant, now);
  if (held) return { work: held, needDescription: 0 };
  const capabilities = input.capabilities ?? [];
  const rule = await pickupRule(claimant.organizationId);
  const { organizationId, actorId } = claimant;
  const candidates = await candidateTasks({
    organizationId,
    capabilities,
    eligible: mayPickUp(rule, actorId),
  });
  const canView = await buildTaskViewFilter(claimant.organizationId, claimant.actorId);
  for (const row of candidates) {
    if (!canView(row)) continue;
    const grant = await canActor(
      claimant.actorId,
      'contribute',
      { kind: 'task', id: row.id, orgId: claimant.organizationId },
      db,
    );
    if (!grant.allow) continue;
    const claim = await insertClaim(claimant, row.id, now);
    if (!claim) continue;
    const started = await startClaimedTask(claimant, row);
    return { work: await claimedWork(claim, started, false), needDescription: 0 };
  }
  if (rule === 'labeled') return { work: null, needDescription: 0 };
  const undescribed = await candidateTasks({
    organizationId,
    capabilities,
    eligible: lacksOnlyDescription(actorId),
  });
  return { work: null, needDescription: undescribed.filter(canView).length };
}

/** Post the submission summary on the task as a comment carrying any deliverables. */
async function postSummary(input: SubmitWorkInput): Promise<string> {
  const { claimant } = input;
  const body =
    input.outcome === 'blocked' && input.blockerReason
      ? `${input.summary}\n\n**Blocked:** ${input.blockerReason}`
      : input.summary;
  const row = await db.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(comment)
      .values({
        organizationId: claimant.organizationId,
        ...authoredContent(claimant.actorId, 'comment'),
        subjectType: 'task',
        subjectId: input.taskId,
        body,
        createdBy: claimant.actorId,
      })
      .returning({ id: comment.id });
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!inserted) throw new Error('comment insert returned no row');
    await claimDeliverables(
      tx,
      claimant.organizationId,
      claimant.actorId,
      { kind: 'comment', id: inserted.id },
      input.attachmentIds,
    );
    return inserted;
  });
  await indexDeliverables(claimant.organizationId, input.attachmentIds);
  await enqueueSearchUpsert(claimant.organizationId, 'comment', row.id);
  return row.id;
}

/** What a submission says stops the work; both null unless it is `blocked`. */
function blockerOf(input: SubmitWorkInput) {
  if (input.outcome !== 'blocked') return { blockerReason: null, blockerTaskId: null };
  const { blockerReason = null, blockerTaskId = null } = input;
  if (!blockerTaskId && !blockerReason?.trim()) {
    throw new ValidationError([
      {
        message: 'A blocked submission needs a blockerReason or a blockerTaskId',
        path: ['blockerReason'],
      },
    ]);
  }
  return { blockerReason, blockerTaskId };
}

/**
 * Close the claimant's claim on a task with an outcome.
 *
 * @remarks
 * `done` completes the task. `needs_review` leaves it started for a person to check. `blocked`
 * leaves it where it is, waiting for the task it names (`work-queue-blocker.ts`) or for a person's
 * answer (`work-queue-handback.ts`). The claim keeps its outcome so Needs you can find it. Every outcome
 * posts the summary as a task comment, with deliverables attached.
 *
 * @param input - The claimant, task, outcome, summary, and optional deliverables.
 * @returns the closed claim's id, the summary comment, and the task's resulting state.
 * @throws {ValidationError} When `blocked` has neither a reason nor a task.
 * @throws {NotFoundError} When the claimant holds no live claim on the task.
 */
export async function submitWork(input: SubmitWorkInput): Promise<SubmitWorkResult> {
  const now = input.now ?? new Date();
  const { claimant } = input;
  const blocker = blockerOf(input);
  await expireIdleClaims(claimant.organizationId, now);
  const [claim] = await db
    .select()
    .from(workClaim)
    .where(and(claimantWhere(claimant), eq(workClaim.taskId, input.taskId)))
    .limit(1);
  if (!claim) throw new NotFoundError('You hold no live claim on this task');
  const [row] = await db.select().from(task).where(eq(task.id, input.taskId)).limit(1);
  /* v8 ignore next -- @preserve defensive: the claim's foreign key cascades on task delete */
  if (!row) throw new NotFoundError('Task not found');
  if (blocker.blockerTaskId) {
    const { organizationId, actorId } = claimant;
    const { blockerTaskId } = blocker;
    await waitForTask({ organizationId, actorId, blocked: row, blockerTaskId });
  }
  const commentId = await postSummary(input);
  const state = input.outcome === 'done' ? await completeTask(row, claimant.actorId) : row.state;
  await db
    .update(workClaim)
    .set({
      releasedAt: now,
      lastActivityAt: now,
      outcome: input.outcome satisfies WorkClaimOutcome,
      summary: input.summary,
      ...blocker,
    })
    .where(eq(workClaim.id, claim.id));
  return { claimId: claim.id, taskId: row.id, outcome: input.outcome, commentId, state };
}
