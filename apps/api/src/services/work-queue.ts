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
import {
  athenaAssignment,
  comment,
  db,
  label,
  task,
  taskDependency,
  taskLabel,
  workClaim,
  type WorkClaimOutcome,
} from '@docket/db';
import { canActor } from '@docket/authz';
import { and, asc, eq, exists, gt, inArray, isNull, lt, not, or, sql } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';
import { z } from 'zod';

import { claimDeliverables, indexDeliverables } from '../content/deliverables';
import { NotFoundError, ValidationError } from '../error';
import { authoredContent } from '../lib/provenance/authored-content';
import { setTaskState } from '../lib/task-state';
import { teamWorkflows } from '../mcp/workflow-states';
import { buildTaskViewFilter } from '../routes/task-helpers';
import { enqueueSearchUpsert } from '../search/write-through';

/** A claim with no activity for this long expires and its task returns to the pool. */
export const CLAIM_IDLE_MS = 30 * 60 * 1000;
/** The label that puts a task in every agent's queue without delegating it to one. */
export const AGENT_READY_LABEL = 'agent-ready';
/**
 * Labels that name a capability a claimant must declare before it may take the task.
 *
 * @remarks
 * `lattice` marks work that needs a Lattice-connected machine (local models, a build host).
 */
export const CAPABILITY_LABELS = ['lattice'] as const;
/** The most candidates one `next_work` call examines before reporting an empty queue. */
const CANDIDATE_LIMIT = 50;
const PRIORITY_ORDER = sql`case ${task.priority}
  when 'urgent' then 0 when 'high' then 1 when 'medium' then 2 when 'low' then 3 else 4 end`;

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

/** The claimed task, as `next_work` returns it. */
export const ClaimedWork = z.object({
  claimId: z.string(),
  taskId: z.string(),
  title: z.string(),
  description: z.string().nullable(),
  priority: z.string(),
  dueDate: z.string().nullable(),
  claimedAt: z.string(),
  expiresAt: z.string(),
  renewed: z.boolean().describe('True when this session already held the claim.'),
});
/** One {@link ClaimedWork}. */
export type ClaimedWork = z.infer<typeof ClaimedWork>;

/** `next_work`'s answer: the claimed task, or none when the queue is empty. */
export const NextWorkResult = z.object({ work: ClaimedWork.nullable() });
/** One {@link NextWorkResult}. */
export type NextWorkResult = z.infer<typeof NextWorkResult>;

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
  /** Required for `blocked`: what stops the work. */
  readonly blockerReason?: string | undefined;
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
type TaskRow = typeof task.$inferSelect;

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
function claimedWork(claim: ClaimRow, row: TaskRow, renewed: boolean): ClaimedWork {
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

/** Tasks carrying a capability label this claimant did not declare. */
function lacksCapability(capabilities: readonly string[]) {
  const missing = CAPABILITY_LABELS.filter((name) => !capabilities.includes(name));
  if (missing.length === 0) return sql`false`;
  return exists(
    db
      .select({ one: sql`1` })
      .from(taskLabel)
      .innerJoin(label, eq(label.id, taskLabel.labelId))
      .where(and(eq(taskLabel.taskId, task.id), inArray(label.name, missing))),
  );
}

/** Open, unclaimed, unblocked tasks this claimant may be handed, best first. */
async function candidateTasks(
  claimant: Claimant,
  capabilities: readonly string[],
): Promise<TaskRow[]> {
  const blocker = alias(task, 'blocker');
  const agentReady = exists(
    db
      .select({ one: sql`1` })
      .from(taskLabel)
      .innerJoin(label, eq(label.id, taskLabel.labelId))
      .where(and(eq(taskLabel.taskId, task.id), eq(label.name, AGENT_READY_LABEL))),
  );
  const liveClaim = exists(
    db
      .select({ one: sql`1` })
      .from(workClaim)
      .where(and(eq(workClaim.taskId, task.id), isNull(workClaim.releasedAt))),
  );
  const parkedSinceLastChange = exists(
    db
      .select({ one: sql`1` })
      .from(workClaim)
      .where(
        and(
          eq(workClaim.taskId, task.id),
          inArray(workClaim.outcome, ['blocked', 'needs_review']),
          gt(workClaim.releasedAt, task.updatedAt),
        ),
      ),
  );
  // Lattice routing turns a labeled task into its owner's Athena assignment; the queue must not
  // hand the same task to a second agent while that assignment is running.
  const activeAssignment = exists(
    db
      .select({ one: sql`1` })
      .from(athenaAssignment)
      .where(
        and(
          eq(athenaAssignment.entityType, 'task'),
          eq(athenaAssignment.entityId, task.id),
          eq(athenaAssignment.status, 'active'),
        ),
      ),
  );
  const openBlocker = exists(
    db
      .select({ one: sql`1` })
      .from(taskDependency)
      .innerJoin(blocker, eq(blocker.id, taskDependency.blockingTaskId))
      .where(
        and(
          eq(taskDependency.blockedTaskId, task.id),
          isNull(blocker.completedAt),
          isNull(blocker.canceledAt),
          isNull(blocker.archivedAt),
        ),
      ),
  );
  return db
    .select()
    .from(task)
    .where(
      and(
        eq(task.organizationId, claimant.organizationId),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
        or(eq(task.delegateId, claimant.actorId), agentReady),
        not(liveClaim),
        not(activeAssignment),
        not(openBlocker),
        not(parkedSinceLastChange),
        not(lacksCapability(capabilities)),
      ),
    )
    .orderBy(PRIORITY_ORDER, sql`${task.dueDate} asc nulls last`, asc(task.createdAt))
    .limit(CANDIDATE_LIMIT);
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

/** The key of the first workflow state of one type on a team. */
async function firstStateOfType(
  organizationId: string,
  teamId: string,
  type: 'started' | 'completed',
): Promise<string | null> {
  const workflows = await teamWorkflows(organizationId, [teamId]);
  return workflows.get(teamId)?.find((state) => state.type === type)?.key ?? null;
}

/** Mark a freshly claimed task as started and, for an agent, delegated to it. */
async function startClaimedTask(claimant: Claimant, row: TaskRow): Promise<TaskRow> {
  if (claimant.isAgent && row.delegateId === null) {
    await db
      .update(task)
      .set({ delegateId: claimant.actorId })
      .where(eq(task.id, row.id));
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
 * closed, and that are either delegated to the caller or labeled {@link AGENT_READY_LABEL},
 * ordered by priority, due date, then age. A task the caller cannot contribute to is skipped.
 *
 * @param input - The claimant, its declared capabilities, and the clock.
 * @returns the claimed work, or `{ work: null }` when the queue is empty.
 */
export async function nextWork(input: NextWorkInput): Promise<NextWorkResult> {
  const now = input.now ?? new Date();
  const { claimant } = input;
  await expireIdleClaims(claimant.organizationId, now);
  const held = await renewHeldClaim(claimant, now);
  if (held) return { work: held };
  const candidates = await candidateTasks(claimant, input.capabilities ?? []);
  const canView = await buildTaskViewFilter(claimant.organizationId, claimant.actorId);
  for (const row of candidates) {
    if (!canView(row)) continue;
    const grant = await canActor(claimant.actorId, 'contribute', {
      kind: 'task',
      id: row.id,
      orgId: claimant.organizationId,
    });
    if (!grant.allow) continue;
    const claim = await insertClaim(claimant, row.id, now);
    if (!claim) continue;
    const started = await startClaimedTask(claimant, row);
    return { work: claimedWork(claim, started, false) };
  }
  return { work: null };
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

/** Move a task to its team's first completed state; returns the resulting state key. */
async function completeTask(claimant: Claimant, row: TaskRow): Promise<string> {
  const done = await firstStateOfType(claimant.organizationId, row.teamId, 'completed');
  if (!done) return row.state;
  const after = await setTaskState({
    organizationId: claimant.organizationId,
    taskId: row.id,
    state: done,
    actorId: claimant.actorId,
  });
  return after?.state ?? row.state;
}

/**
 * Close the claimant's claim on a task with an outcome.
 *
 * @remarks
 * `done` completes the task. `needs_review` leaves it started for a person to check, and
 * `blocked` leaves it where it is; both keep the task out of the queue until someone changes it,
 * and the claim keeps its outcome so review lists can find it. Every outcome posts the summary as a task
 * comment, with deliverables attached.
 *
 * @param input - The claimant, task, outcome, summary, and optional deliverables.
 * @returns the closed claim's id, the summary comment, and the task's resulting state.
 * @throws {ValidationError} When `blocked` has no reason.
 * @throws {NotFoundError} When the claimant holds no live claim on the task.
 */
export async function submitWork(input: SubmitWorkInput): Promise<SubmitWorkResult> {
  const now = input.now ?? new Date();
  const { claimant } = input;
  if (input.outcome === 'blocked' && !input.blockerReason?.trim()) {
    throw new ValidationError([
      { message: 'A blocked submission needs a blockerReason', path: ['blockerReason'] },
    ]);
  }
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
  const commentId = await postSummary(input);
  const state = input.outcome === 'done' ? await completeTask(claimant, row) : row.state;
  await db
    .update(workClaim)
    .set({
      releasedAt: now,
      lastActivityAt: now,
      outcome: input.outcome satisfies WorkClaimOutcome,
      summary: input.summary,
      blockerReason: input.outcome === 'blocked' ? (input.blockerReason ?? null) : null,
    })
    .where(eq(workClaim.id, claim.id));
  return { claimId: claim.id, taskId: row.id, outcome: input.outcome, commentId, state };
}
