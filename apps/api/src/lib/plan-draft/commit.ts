import { settleCreationParents } from '../work-creation/service';
import { deferWorkCreationEffects } from '../work-creation/effects';
import type { DeferredWorkEffect } from '../work-creation/types';
/**
 * `@docket/api` — confirming plan draft nodes into real work.
 *
 * @remarks
 * Confirming is the one moment a plan touches the workspace. The selected refs are closed over
 * their unconfirmed ancestors, mapped onto the organize tool's item shape, and placed through the
 * same reconciling create-or-match walk in one serializable transaction. A task filed under
 * another task is created as its subtask, after the parent and in the parent's project, whether
 * that parent lands in this commit or was confirmed by an earlier one. Inside that transaction
 * the document is rewritten with the real ids, the many-to-many initiative links and the
 * dependency edges whose ends both exist are written, and the whole thing is recorded as a change
 * set the `undo` tool understands. A failure anywhere leaves nothing behind.
 *
 * Both doors — the canvas's own commit route and Athena's `plan_commit` tool — call
 * {@link commitPlanNodes} with an actor they have already authorized.
 */
import { db, planDraft, task } from '@docket/db';
import type { RecordedOrigin } from '@docket/work/provenance-contract';
import { canActor } from '@docket/authz';
import type {
  PlanCommitCounts,
  PlanDocument,
  PlanNode,
  PlanPlaced,
} from '@docket/work/plan-draft-contract';
import { planCommitCounts, planCounts, planNodeClosure } from '@docket/work/plan-draft';
import { and, eq, inArray } from 'drizzle-orm';

import { CapabilityError, NotFoundError, ValidationError } from '../../error';
import { recordChangeSetInTx, type RecordedChange } from '../../mcp/change-set';
import {
  assertPriorities,
  inParentOrder,
  resolveItem,
  type OrganizeItem,
  type Placed,
  type Placement,
  type Tx,
} from '../organize/place';
import { originFor } from '../provenance/context';
import { resolveLandingTarget } from '../task-landing';
import { serializableTx } from '../serializable-tx';
import { resolveStateTransition } from '../../mcp/tools-shared';
import { loadOwnedPlan, ownerActorInOrg, type PlanDraftRow } from './store';
import { preparePlanTemplate } from './template-defaults';
import { authorizePlanCommit } from './commit-authorization';
import { toOrganizeItem } from './commit-item';
import {
  createPlacementForest,
  prepareForestItem,
  applyPlacementForest,
  type PreparedPlacementForest,
} from '../organize/forest';
import { preparePlanLinks, planLinkDependencies, applyPlanLinks } from './commit-links';
import { rememberBlueprintReceipt } from '../work-template-blueprints/receipt';

/** What a commit produced. */
export interface CommitPlanResult {
  /** The plan after its confirmed nodes were written back. */
  readonly row: PlanDraftRow;
  /** Every node the commit touched, parents first. */
  readonly placed: PlanPlaced[];
  /** Placement rows with titles and product app links for MCP responses. */
  readonly placedDetails: readonly Placed[];
  /** What was created, per kind, for the confirmation line the client renders. */
  readonly createdCounts: PlanCommitCounts;
  /** The change set `undo` accepts, or null when nothing was created. */
  readonly changeSetId: string | null;
}

import type { TeamId } from '@docket/identity-access/ids';
import type { OptionalChoice } from '@docket/work/work-template-blueprint';

/** Per-node blueprint selection options passed at commit. */
export interface PlanBlueprintOption {
  readonly previewToken?: string | undefined;
  readonly creationTeamId?: TeamId | undefined;
  readonly optionalChoices?: readonly OptionalChoice[] | undefined;
}

/** What {@link commitPlanNodes} needs from its caller. */
export interface CommitPlanInput {
  readonly row: PlanDraftRow;
  readonly refs: readonly string[];
  /** The owner's actor in the plan's workspace, already authorized to contribute. */
  readonly actorId: string;
  readonly origin: RecordedOrigin;
  readonly blueprintOptions?: Readonly<Record<string, PlanBlueprintOption>> | undefined;
}

/** Where a subtask's feature task already lives, once that task is a real record. */
interface ConfirmedParentTask {
  /** The real task the subtask hangs from. */
  readonly taskId: string;
  /** The project that task sits in, which the subtask inherits. */
  readonly projectId: string | null;
}

/** The real task id each subtask in the closure hangs from, for parents outside this commit. */
function alreadyRealParents(
  closureRefs: readonly string[],
  byRef: ReadonlyMap<string, PlanNode>,
  closure: ReadonlySet<string>,
): Map<string, string> {
  const wanted = new Map<string, string>();
  for (const ref of closureRefs) {
    const node = byRef.get(ref);
    if (node?.kind !== 'task' || node.parentRef === null || closure.has(node.parentRef)) continue;
    const parent = byRef.get(node.parentRef);
    if (parent?.kind !== 'task' || parent.objectId === null) continue;
    wanted.set(ref, parent.objectId);
  }
  return wanted;
}

/**
 * The already-real tasks that draft subtasks in this closure hang from.
 *
 * @remarks
 * A person often confirms a feature task in one pass and its engineering subtasks in the next, so
 * the parent is not in this commit's closure at all. Read before the transaction opens, like every
 * other lookup here, so a reference that has gone missing fails before anything is written.
 *
 * @param orgId - The workspace the plan writes into.
 * @param closureRefs - The nodes this commit will create.
 * @param byRef - Every node of the document, by ref.
 * @param closure - The same refs as a set, for asking whether a parent lands in this commit.
 * @returns the parent task per child node ref, for children whose parent is already real.
 */
async function loadConfirmedParentTasks(
  orgId: string,
  closureRefs: readonly string[],
  byRef: ReadonlyMap<string, PlanNode>,
  closure: ReadonlySet<string>,
): Promise<Map<string, ConfirmedParentTask>> {
  const wanted = alreadyRealParents(closureRefs, byRef, closure);
  if (wanted.size === 0) return new Map();
  const rows = await db
    .select({ id: task.id, projectId: task.projectId })
    .from(task)
    .where(and(eq(task.organizationId, orgId), inArray(task.id, [...new Set(wanted.values())])));
  const projectByTaskId = new Map(rows.map((row) => [row.id, row.projectId]));
  const resolved = new Map<string, ConfirmedParentTask>();
  for (const [ref, taskId] of wanted) {
    if (!projectByTaskId.has(taskId)) continue;
    resolved.set(ref, { taskId, projectId: projectByTaskId.get(taskId) ?? null });
  }
  return resolved;
}

/** Everything the link and finalize steps share inside the commit transaction. */
interface CommitContext {
  readonly tx: Tx;
  readonly orgId: string;
  readonly document: PlanDocument;
  readonly byRef: ReadonlyMap<string, PlanNode>;
  readonly placedByRef: ReadonlyMap<string, Placed>;
  readonly changes: RecordedChange[];
}

/** The document with every placed node marked confirmed and carrying its real id. */
function confirmDocument(
  document: PlanDocument,
  placedByRef: ReadonlyMap<string, Placed>,
): PlanDocument {
  return {
    ...document,
    nodes: document.nodes.map((node) => {
      const placed = placedByRef.get(node.ref);
      if (!placed) return node;
      // A created node is edited in the workspace from here on, so its draft checks are done.
      const { checks: _done, ...created } = node;
      return { ...created, status: 'confirmed', objectId: placed.id };
    }),
  };
}

/** What the placement walk builds up as it goes, and what the steps after it read. */
interface PlacementLedger {
  readonly effects: DeferredWorkEffect[];
  /** Every node placed, in the order it was placed. */
  readonly placed: Placed[];
  /** The same placements by plan ref. */
  readonly placedByRef: Map<string, Placed>;
  /** The project each placed task landed in, by plan ref. */
  readonly projectByRef: Map<string, string | null>;
  /** The creates to record on the change set. */
  readonly changes: RecordedChange[];
  /** The parent of every task this commit actually created, for the completion policy. */
  readonly parentTaskIds: (string | null)[];
}

/** Clear attempt-local state before a serializable transaction retries the whole forest. */
function resetPlacementLedger(ledger: PlacementLedger): void {
  ledger.placed.length = 0;
  ledger.placedByRef.clear();
  ledger.projectByRef.clear();
  ledger.changes.length = 0;
  ledger.parentTaskIds.length = 0;
  ledger.effects.length = 0;
}

/** Where a commit lands work by default, when the item names nothing narrower. */
interface CommitLanding {
  readonly origin: RecordedOrigin;
  readonly orgId: string;
  readonly actorId: string;
  readonly landingTeamId: string;
}

interface PlacePreparedInput {
  readonly tx: Tx;
  readonly landing: CommitLanding;
  readonly prepared: readonly PreparedItem[];
  readonly confirmedParents: ReadonlyMap<string, ConfirmedParentTask>;
  readonly byRef: ReadonlyMap<string, PlanNode>;
  readonly blueprintOptions: Readonly<Record<string, PlanBlueprintOption>> | undefined;
  readonly ledger: PlacementLedger;
}

/** Place every prepared item in order, recording what each became on the ledger. */
async function placePrepared(params: PlacePreparedInput): Promise<PreparedPlacementForest> {
  const { tx, landing, prepared, confirmedParents, byRef, blueprintOptions, ledger } = params;
  const forest = await createPlacementForest(tx, landing.orgId, landing.actorId);
  for (const entry of prepared) {
    const milestoneRef = byRef.get(entry.item.ref)?.fields.milestoneRef ?? null;
    const at = placementFor(entry.item, entry.refs, { ...ledger, confirmedParents }, milestoneRef);
    const bp = blueprintOptions?.[entry.item.ref];
    const placed = await prepareForestItem(tx, forest, {
      origin: landing.origin,
      orgId: landing.orgId,
      actorId: landing.actorId,
      item: entry.item,
      templateId: entry.item.template,
      at,
      teamId: entry.refs.teamId ?? landing.landingTeamId,
      leadTeamId: entry.refs.leadTeamId,
      cycleId: entry.refs.cycleId,
      state: entry.state,
      assigneeId: entry.refs.assigneeId,
      delegateId: entry.refs.delegateId,
      ownerId: entry.refs.ownerId,
      leadId: entry.refs.leadId,
      ...(bp
        ? {
            blueprint: {
              previewToken: bp.previewToken,
              creationTeamId: bp.creationTeamId,
              optionalChoices: bp.optionalChoices ?? [],
            },
          }
        : {}),
    });
    ledger.placed.push(placed);
    ledger.placedByRef.set(entry.item.ref, placed);
    if (placed.kind === 'task') ledger.projectByRef.set(entry.item.ref, at.projectId);
  }
  return forest;
}

interface CommitRunState {
  readonly input: CommitPlanInput;
  readonly closure: ReadonlySet<string>;
  readonly byRef: ReadonlyMap<string, PlanNode>;
  readonly prepared: readonly PreparedItem[];
  readonly confirmedParents: ReadonlyMap<string, ConfirmedParentTask>;
  readonly landingTeamId: string;
  readonly firstTitle: string | undefined;
  readonly ledger: PlacementLedger;
}

async function runCommitTransaction(run: CommitRunState) {
  const { input, closure, byRef, prepared, confirmedParents, landingTeamId, firstTitle, ledger } =
    run;
  const orgId = input.row.organizationId;
  const { actorId } = input;
  const origin = planOrigin(input.origin, input.row);
  let outcome: { readonly row: PlanDraftRow; readonly changeSetId: string | null } | undefined;
  await serializableTx(async (tx) => {
    resetPlacementLedger(ledger);
    outcome = undefined;
    await authorizePlanCommit({ document: input.row.document, closure, orgId, actorId }, tx);
    const forest = await placePrepared({
      tx,
      landing: { orgId, actorId, landingTeamId, origin },
      prepared,
      confirmedParents,
      byRef,
      blueprintOptions: input.blueprintOptions,
      ledger,
    });
    const context: CommitContext = {
      tx,
      orgId,
      document: input.row.document,
      byRef,
      placedByRef: ledger.placedByRef,
      changes: ledger.changes,
    };
    const links = await preparePlanLinks({ ...context, actorId }, forest);
    const mutation = await applyPlacementForest(tx, forest, planLinkDependencies(links));
    ledger.changes.push(...mutation.changes, ...(await applyPlanLinks(tx, orgId, links, actorId)));
    ledger.effects.push(...mutation.effects);
    ledger.parentTaskIds.push(...mutation.parentTaskIds);
    const settled = await settleCreationParents(tx, orgId, ledger.parentTaskIds);
    ledger.changes.push(...settled.changes);
    ledger.effects.push(...settled.effects);
    outcome = await finalizeCommit(
      context,
      { row: input.row, actorId, origin, firstTitle },
      ledger.placed,
    );
    await rememberBlueprintReceipt(tx, mutation.created, outcome.changeSetId);
  });
  return outcome;
}

/**
 * Create the named draft nodes, plus their unconfirmed ancestors, as real objects.
 *
 * @throws {ValidationError} When no named ref is a draft node.
 * @throws {NotFoundError} When the workspace has no team to land work in.
 */
export async function commitPlanNodes(input: CommitPlanInput): Promise<CommitPlanResult> {
  const { row, actorId } = input;
  const orgId = row.organizationId;
  const closureRefs = planNodeClosure(row.document, input.refs);
  if (closureRefs.length === 0) {
    throw new ValidationError([{ message: 'Nothing here is still a draft.', path: ['refs'] }]);
  }
  const closure = new Set(closureRefs);
  const byRef = new Map(row.document.nodes.map((node) => [node.ref, node]));
  const items = closureRefs.map((ref) => {
    const node = byRef.get(ref);
    /* v8 ignore next -- @preserve defensive: closure refs come from the document */
    if (!node) throw new Error('closure named an unknown ref');
    return toOrganizeItem(node, byRef, closure);
  });
  const ordered = inParentOrder(items);
  assertPriorities(ordered);
  const landing = await resolveLandingTarget(orgId, actorId);
  if (!landing) throw new NotFoundError('No team to plan into');
  const prepared = await prepareItems({ orgId, actorId, byRef }, ordered, landing);
  const confirmedParents = await loadConfirmedParentTasks(orgId, closureRefs, byRef, closure);
  const ledger: PlacementLedger = {
    effects: [],
    placed: [],
    placedByRef: new Map(),
    projectByRef: new Map(),
    changes: [],
    parentTaskIds: [],
  };
  const outcome = await runCommitTransaction({
    input,
    closure,
    byRef,
    prepared,
    confirmedParents,
    landingTeamId: landing.teamId,
    firstTitle: ordered[0]?.title,
    ledger,
  });
  deferWorkCreationEffects(ledger.effects);
  /* v8 ignore next -- @preserve defensive: the transaction always sets the outcome */
  if (!outcome) throw new Error('plan commit produced no outcome');
  const planPlaced: PlanPlaced[] = ledger.placed.map((entry) => ({
    ref: entry.ref,
    kind: entry.kind,
    id: entry.id,
    created: entry.created,
  }));
  return {
    row: outcome.row,
    placed: planPlaced,
    placedDetails: [...ledger.placed],
    createdCounts: planCommitCounts(row.document, planPlaced),
    changeSetId: outcome.changeSetId,
  };
}

/** One item resolved and ready to place: its descriptors and its workflow state. */
interface PreparedItem {
  readonly item: OrganizeItem;
  readonly refs: Awaited<ReturnType<typeof resolveItem>>;
  readonly state: Awaited<ReturnType<typeof resolveStateTransition>>;
}

/**
 * Resolve every item's descriptors and workflow state before the transaction opens, exactly as
 * `organize` does: a bad reference fails before a single row is written, and no read runs on a
 * connection the transaction already holds.
 */
async function prepareItems(
  {
    orgId,
    actorId,
    byRef,
  }: { orgId: string; actorId: string; byRef: ReadonlyMap<string, PlanNode> },
  ordered: readonly OrganizeItem[],
  landing: NonNullable<Awaited<ReturnType<typeof resolveLandingTarget>>>,
): Promise<PreparedItem[]> {
  return Promise.all(
    ordered.map(async (supplied, index) => {
      const refs = await resolveItem(orgId, supplied);
      const item = await preparePlanTemplate(
        { orgId, actorId },
        supplied,
        refs.teamId ?? landing.teamId,
        byRef.get(supplied.ref)?.inheritedLabelIds,
      );
      const state =
        item.state === undefined
          ? {
              statusId: landing.statusId,
              state: landing.state,
              completedAt: null,
              canceledAt: null,
            }
          : await resolveStateTransition(
              orgId,
              refs.teamId ?? landing.teamId,
              item.state,
              `refs.${index}.status`,
            );
      return { item, refs, state };
    }),
  );
}

/** What {@link placementFor} reads to resolve one item's parents. */
interface PlacementContext {
  /** Nodes already placed in this commit, by plan ref. */
  readonly placedByRef: ReadonlyMap<string, Placed>;
  /** The project each placed task landed in, by plan ref, so its subtasks inherit it. */
  readonly projectByRef: ReadonlyMap<string, string | null>;
  /** Feature tasks confirmed by an earlier commit, keyed by the subtask's plan ref. */
  readonly confirmedParents: ReadonlyMap<string, ConfirmedParentTask>;
}

/** The real task a subtask hangs from: one placed in this commit, or one confirmed earlier. */
function subtaskParent(
  item: OrganizeItem,
  context: PlacementContext,
): ConfirmedParentTask | undefined {
  const confirmed = context.confirmedParents.get(item.ref);
  if (confirmed) return confirmed;
  const local = item.parent === undefined ? undefined : context.placedByRef.get(item.parent);
  if (local?.kind !== 'task') return undefined;
  return { taskId: local.id, projectId: context.projectByRef.get(local.ref) ?? null };
}

/**
 * Where one item lands: a parent placed in this commit wins over a resolved descriptor.
 *
 * @remarks
 * A subtask takes its parent's project rather than none at all, so the engineering work under a
 * feature task shows up in the same project as the feature — the real subtask route does the same
 * inheritance, and a plan should not be the one path that drops it.
 */
function nodeMilestoneFallback(
  local: Placed | undefined,
  milestoneRef: string | null,
  placedByRef: ReadonlyMap<string, Placed>,
  fallback: string | null,
): string | null {
  if (local?.kind === 'milestone') return local.id;
  if (milestoneRef !== null) {
    const placedMilestone = placedByRef.get(milestoneRef);
    if (placedMilestone) return placedMilestone.id;
  }
  return fallback;
}

function resolveProjectId(
  local: Placed | undefined,
  parentTask: ConfirmedParentTask | undefined,
  fallback: string | null,
): string | null {
  if (local?.kind === 'project') return local.id;
  return local?.projectId ?? parentTask?.projectId ?? fallback;
}

function placementFor(
  item: OrganizeItem,
  refs: Awaited<ReturnType<typeof resolveItem>>,
  context: PlacementContext,
  milestoneRef: string | null = null,
): Placement {
  const local = item.parent === undefined ? undefined : context.placedByRef.get(item.parent);
  const parentTask = subtaskParent(item, context);
  return {
    projectId: resolveProjectId(local, parentTask, refs.projectId),
    programId: local?.kind === 'program' ? local.id : refs.programId,
    initiativeId: local?.kind === 'initiative' ? local.id : refs.initiativeId,
    milestoneId: nodeMilestoneFallback(local, milestoneRef, context.placedByRef, refs.milestoneId),
    parentTaskId: parentTask?.taskId ?? null,
  };
}

/**
 * The caller's origin with the plan and its owner stamped on.
 *
 * @remarks
 * Recorded for both doors, not just Athena's. A commit from the canvas carries no agent session,
 * and the undo route answers "is this yours?" from the origin alone, so without the plan on it the
 * person who pressed Confirm would have nothing to undo.
 */
function planOrigin(origin: RecordedOrigin, row: PlanDraftRow): RecordedOrigin {
  return { ...origin, planId: row.id, planOwnerUserId: row.ownerUserId };
}

/** Who is committing what, for the change set header. */
interface CommitMeta {
  readonly row: PlanDraftRow;
  readonly actorId: string;
  readonly origin: RecordedOrigin;
  /** The first placed item's title, for a one-item summary. */
  readonly firstTitle: string | undefined;
}

/** Write the confirmed document back and record the change set, inside the transaction. */
async function finalizeCommit(
  context: CommitContext,
  meta: CommitMeta,
  placed: readonly Placed[],
): Promise<{ readonly row: PlanDraftRow; readonly changeSetId: string | null }> {
  const { row, actorId, origin, firstTitle } = meta;
  const document = confirmDocument(row.document, context.placedByRef);
  const status = planCounts(document).draft === 0 ? 'committed' : 'active';
  const written = await context.tx
    .update(planDraft)
    .set({ document, status, revision: row.revision + 1 })
    .where(eq(planDraft.id, row.id))
    .returning();
  const updated = written[0];
  /* v8 ignore next -- @preserve defensive: update always returns a row */
  if (!updated) throw new Error('plan update returned no row');
  const created = placed.filter((entry) => entry.created).length;
  const changeSetId = await recordChangeSetInTx(context.tx, {
    orgId: context.orgId,
    actorId,
    origin,
    summary:
      created === 1 && firstTitle !== undefined
        ? `Created "${firstTitle}"`
        : `Created ${created} items`,
    changes: context.changes,
  });
  return { row: updated, changeSetId };
}

/**
 * Confirm nodes on behalf of the plan's owner, authorizing them in the plan's workspace first.
 *
 * @throws {NotFoundError} When the plan is missing, archived, foreign, or the owner is no longer a
 *   member of its workspace.
 * @throws {CapabilityError} When the owner may view the workspace but not contribute to it.
 */
export async function commitOwnedPlan(
  ownerUserId: string,
  id: string,
  refs: readonly string[],
): Promise<CommitPlanResult> {
  const origin = originFor('plan_commit');
  const row = await loadOwnedPlan(ownerUserId, id);
  if (row.status === 'archived') throw new NotFoundError('Plan not found');
  const actorId = await ownerActorInOrg(ownerUserId, row.organizationId);
  if (actorId === null) throw new NotFoundError('Workspace not found');
  const decision = await canActor(
    actorId,
    'contribute',
    { kind: 'organization', id: row.organizationId, orgId: row.organizationId },
    db,
  );
  if (!decision.allow) {
    if (decision.effectiveCapability === null) throw new NotFoundError('Workspace not found');
    throw new CapabilityError();
  }
  return commitPlanNodes({ row, refs, actorId, origin });
}
