/**
 * `domain packages` — the plan document reducer.
 *
 * @remarks
 * Every edit to a plan draft, whether Athena's or the person's, goes through {@link applyPlanOps}.
 * The API runs it before writing and the web client runs it for optimistic updates, so both sides
 * agree on every rule: which fields a kind carries, which parent a kind may sit under, that a
 * confirmed node is read-only in the document, and that a batch either applies whole or leaves
 * the document untouched.
 *
 * The reducer is pure. Template payloads arrive through {@link PlanOpEnvironment} so the module
 * needs no I/O of its own.
 */
import type {
  PlanCheckField,
  PlanCommitCounts,
  PlanDocument,
  PlanDocumentOp,
  PlanNode,
  PlanNodeCheck,
  PlanNodeFields,
  PlanNodeKind,
  PlanOp,
  PlanPlaced,
} from './contracts/plan-draft';
import type { TemplateDraft } from './contracts/template';
import {
  PlanOpError,
  assertInitiativeRefs,
  assertParent,
  assertTaskDepth,
  planNode,
  reaches,
  subtreeRefs,
} from './plan-draft-rules';

export { PlanOpError, planNode } from './plan-draft-rules';

/** A plan with nothing in it yet. */
export const EMPTY_PLAN_DOCUMENT: PlanDocument = { nodes: [], edges: [] };

/** What the reducer needs from outside: the payload behind a template id. */
export interface PlanOpEnvironment {
  /** The template's draft, or undefined when no such template is visible. */
  templatePayload(templateId: string, workTypeVersionId?: string): TemplateDraft | undefined;
  /** The matching immutable publication; private drafts have no version. */
  templateVersionId?(templateId: string, workTypeVersionId?: string): PlanNode['workTypeVersionId'];
}

/** Which fields each kind carries. */
const FIELDS_BY_KIND: Readonly<Record<PlanNodeKind, ReadonlySet<keyof PlanNodeFields>>> = {
  initiative: new Set([
    'title',
    'summary',
    'description',
    'status',
    'priority',
    'health',
    'updateCadence',
    'ownerId',
    'labelIds',
    'targetDate',
  ]),
  program: new Set([
    'title',
    'summary',
    'description',
    'status',
    'health',
    'visibility',
    'ownerId',
    'labelIds',
  ]),
  project: new Set([
    'title',
    'summary',
    'description',
    'status',
    'priority',
    'health',
    'visibility',
    'leadId',
    'teamId',
    'labelIds',
    'startDate',
    'targetDate',
  ]),
  task: new Set([
    'title',
    'description',
    'status',
    'priority',
    'assigneeId',
    'teamId',
    'labelIds',
    'startDate',
    'dueDate',
    'estimate',
  ]),
};

/** The template keys a kind merges, in the order they are copied. */
const TEMPLATE_FIELD_KEYS: Readonly<Record<PlanNodeKind, readonly (keyof PlanNodeFields)[]>> = {
  initiative: ['summary', 'description', 'status', 'priority', 'updateCadence', 'health'],
  program: ['summary', 'description', 'status', 'health', 'visibility'],
  project: ['summary', 'description', 'status', 'health'],
  task: ['description', 'priority', 'labelIds'],
};

function assertFieldsForKind(
  index: number,
  kind: PlanNodeKind,
  fields: Readonly<Record<string, unknown>>,
): void {
  for (const key of Object.keys(fields) as (keyof PlanNodeFields)[]) {
    if (!FIELDS_BY_KIND[kind].has(key)) {
      throw new PlanOpError(index, `ops.${index}.fields.${key}`, `A ${kind} has no ${key}.`);
    }
  }
}

/** A partial patch with every `undefined` entry dropped, so it cannot erase a required field. */
function definedEntries(patch: Readonly<Record<string, unknown>>): Record<string, unknown> {
  return Object.fromEntries(Object.entries(patch).filter(([, value]) => value !== undefined));
}

function requireNode(index: number, document: PlanDocument, ref: string, path: string): PlanNode {
  const node = planNode(document, ref);
  if (!node) throw new PlanOpError(index, path, `No node has ref "${ref}".`);
  return node;
}

function requireDraft(index: number, document: PlanDocument, ref: string, path: string): PlanNode {
  const node = requireNode(index, document, ref, path);
  if (node.status === 'confirmed') {
    throw new PlanOpError(index, path, 'That node is already created; edit it in the workspace.');
  }
  return node;
}

/** Order nodes so every parent precedes its children, keeping source order otherwise. */
function parentsFirst(nodes: readonly PlanNode[]): PlanNode[] {
  const byRef = new Map(nodes.map((node) => [node.ref, node]));
  const ordered: PlanNode[] = [];
  const done = new Set<string>();
  const visit = (node: PlanNode): void => {
    if (done.has(node.ref)) return;
    done.add(node.ref);
    const parent = node.parentRef === null ? undefined : byRef.get(node.parentRef);
    if (parent) visit(parent);
    ordered.push(node);
  };
  for (const node of nodes) visit(node);
  return ordered;
}

/** Reject an upsert that would touch a created node or change a node's kind. */
function assertUpsertAllowed(
  existing: PlanNode | undefined,
  op: Extract<PlanOp, { op: 'upsert_node' }>,
  index: number,
): void {
  if (existing?.status === 'confirmed') {
    throw new PlanOpError(
      index,
      `ops.${index}.node.ref`,
      'That node is already created; edit it in the workspace.',
    );
  }
  if (existing && existing.kind !== op.node.kind) {
    throw new PlanOpError(index, `ops.${index}.node.kind`, 'A node cannot change kind.');
  }
  if (!existing && (op.node.fields.title ?? '').trim().length === 0) {
    throw new PlanOpError(index, `ops.${index}.node.fields.title`, 'A new node needs a title.');
  }
  assertFieldsForKind(index, op.node.kind, op.node.fields);
  if (op.node.kind === 'project') return;
  for (const key of ['initiativeRefs', 'initiativeIds'] as const) {
    if ((op.node[key] ?? []).length > 0) {
      throw new PlanOpError(index, `ops.${index}.node.${key}`, `Only a project joins initiatives.`);
    }
  }
}

/**
 * Give a project that names initiatives but no parent the first of them as its parent.
 *
 * @remarks
 * A project always sits under one node, and `initiativeRefs` names any further initiatives it also
 * belongs to. "This project belongs to the Spring initiative" is a complete placement, so it is
 * read as one rather than refused for want of a separate parent.
 */
function settleParent(node: PlanNode): PlanNode {
  if (node.kind !== 'project' || node.parentRef !== null) return node;
  return { ...node, parentRef: node.initiativeRefs[0] ?? null };
}

/** A project's extra initiatives without the parent it already sits under, so it links once. */
function withoutRepeatedParent(node: PlanNode): PlanNode {
  if (!node.initiativeRefs.includes(node.parentRef ?? '')) return node;
  return { ...node, initiativeRefs: node.initiativeRefs.filter((ref) => ref !== node.parentRef) };
}

/** The node carrying `checks`, with the key left off when there are none. */
function withChecks(node: PlanNode, checks: readonly PlanNodeCheck[] | undefined): PlanNode {
  const { checks: _previous, ...rest } = node;
  return checks === undefined || checks.length === 0 ? rest : { ...rest, checks: [...checks] };
}

/**
 * The node with every check on `fields` settled.
 *
 * @remarks
 * A check asks the person to look at one thing. Changing that thing answers it, so the reducer
 * settles the check on the edit itself rather than leaving the person a second step.
 */
function settleChecks(node: PlanNode, fields: readonly PlanCheckField[]): PlanNode {
  if (node.checks === undefined || fields.length === 0) return node;
  return withChecks(
    node,
    node.checks.filter((check) => !fields.includes(check.field)),
  );
}

/** The checked fields an edit changed: the title, the due date, or where the node sits. */
function changedCheckFields(before: PlanNode, after: PlanNode): PlanCheckField[] {
  const changed: PlanCheckField[] = [];
  if (before.fields.title !== after.fields.title) changed.push('title');
  if ((before.fields.dueDate ?? null) !== (after.fields.dueDate ?? null)) changed.push('dueDate');
  if (before.parentRef !== after.parentRef) changed.push('placement');
  return changed;
}

/** The document with each named node's dependency checks settled. */
function settleDependencyChecks(document: PlanDocument, refs: readonly string[]): PlanDocument {
  return {
    ...document,
    nodes: document.nodes.map((node) =>
      refs.includes(node.ref) ? settleChecks(node, ['dependencies']) : node,
    ),
  };
}

/**
 * The supplied value when the op carried one, else the fallback.
 *
 * @remarks
 * `null` counts as supplied: clearing a parent or a template is a real instruction, which is why
 * this is not `??`.
 */
function supplied<T>(value: T | undefined, fallback: T): T {
  if (value === undefined) return fallback;
  return value;
}

/** The node an upsert produces: supplied keys win, omitted keys keep the existing values. */
function mergeUpsert(
  existing: PlanNode | undefined,
  node: Extract<PlanOp, { op: 'upsert_node' }>['node'],
): PlanNode {
  const base: PlanNode = existing ?? {
    ref: node.ref,
    kind: node.kind,
    parentRef: null,
    initiativeRefs: [],
    initiativeIds: [],
    // A new node always has a title: `assertUpsertAllowed` refused it otherwise.
    fields: { ...node.fields, title: node.fields.title ?? '' },
    templateId: null,
    status: 'draft',
    objectId: null,
  };
  return {
    ref: node.ref,
    kind: node.kind,
    parentRef: supplied(node.parentRef, base.parentRef),
    initiativeRefs: supplied(node.initiativeRefs, base.initiativeRefs),
    initiativeIds: supplied(node.initiativeIds, base.initiativeIds),
    fields: { ...base.fields, ...node.fields, title: node.fields.title ?? base.fields.title },
    templateId: supplied(node.templateId, base.templateId),
    workTypeVersionId:
      node.templateId === undefined || node.templateId === base.templateId
        ? base.workTypeVersionId
        : undefined,
    inheritedLabelIds: node.fields.labelIds === undefined ? base.inheritedLabelIds : undefined,
    status: 'draft',
    objectId: null,
    ...(base.checks === undefined ? {} : { checks: base.checks }),
  };
}

/** The upserted node's checks: the old ones less what the upsert changed. */
function upsertChecks(existing: PlanNode | undefined, merged: PlanNode): PlanNode {
  return existing ? settleChecks(merged, changedCheckFields(existing, merged)) : merged;
}

function applyUpsert(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'upsert_node' }>,
  index: number,
): PlanDocument {
  const existing = planNode(document, op.node.ref);
  assertUpsertAllowed(existing, op, index);
  const next = settleParent(upsertChecks(existing, mergeUpsert(existing, op.node)));
  const nodes = existing
    ? document.nodes.map((node) => (node.ref === next.ref ? next : node))
    : [...document.nodes, next];
  return { ...document, nodes };
}

function applyRemove(document: PlanDocument, ref: string, index: number): PlanDocument {
  requireDraft(index, document, ref, `ops.${index}.ref`);
  const gone = subtreeRefs(document, ref);
  for (const member of gone) {
    if (planNode(document, member)?.status === 'confirmed') {
      throw new PlanOpError(index, `ops.${index}.ref`, 'A created node is inside that subtree.');
    }
  }
  return {
    nodes: document.nodes
      .filter((node) => !gone.has(node.ref))
      .map((node) => ({
        ...node,
        initiativeRefs: node.initiativeRefs.filter((candidate) => !gone.has(candidate)),
      })),
    edges: document.edges.filter((edge) => !gone.has(edge.fromRef) && !gone.has(edge.toRef)),
  };
}

function applyAddEdge(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'add_edge' }>,
  index: number,
): PlanDocument {
  const from = requireNode(index, document, op.fromRef, `ops.${index}.fromRef`);
  const to = requireNode(index, document, op.toRef, `ops.${index}.toRef`);
  const path = `ops.${index}.toRef`;
  if (from.ref === to.ref) throw new PlanOpError(index, path, 'A node cannot block itself.');
  if (from.kind !== to.kind || from.kind === 'initiative' || from.kind === 'program') {
    throw new PlanOpError(index, path, 'Dependencies join two projects or two tasks.');
  }
  if (from.status === 'confirmed' && to.status === 'confirmed') {
    throw new PlanOpError(index, path, 'Both are already created; link them in the workspace.');
  }
  if (document.edges.some((edge) => edge.fromRef === op.fromRef && edge.toRef === op.toRef)) {
    return document;
  }
  if (reaches(document, op.toRef, op.fromRef)) {
    throw new PlanOpError(index, path, 'That dependency would make a cycle.');
  }
  return settleDependencyChecks(
    {
      ...document,
      edges: [...document.edges, { fromRef: op.fromRef, toRef: op.toRef, kind: 'blocks' }],
    },
    [op.fromRef, op.toRef],
  );
}

function applyRemoveEdge(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'remove_edge' }>,
): PlanDocument {
  const edges = document.edges.filter(
    (edge) => !(edge.fromRef === op.fromRef && edge.toRef === op.toRef),
  );
  if (edges.length === document.edges.length) return document;
  return settleDependencyChecks({ ...document, edges }, [op.fromRef, op.toRef]);
}

/** The document with a draft node's checks replaced; `clear_checks` passes none. */
function applySetChecks(
  document: PlanDocument,
  ref: string,
  checks: readonly PlanNodeCheck[] | undefined,
  index: number,
): PlanDocument {
  const node = requireDraft(index, document, ref, `ops.${index}.ref`);
  return replaceNode(document, withChecks(node, checks));
}

function applyTemplate(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'apply_template' }>,
  index: number,
  env: PlanOpEnvironment,
): PlanDocument {
  const node = requireDraft(index, document, op.ref, `ops.${index}.ref`);
  const payload = env.templatePayload(op.templateId, op.workTypeVersionId);
  const path = `ops.${index}.templateId`;
  const workTypeVersionId = env.templateVersionId?.(op.templateId, op.workTypeVersionId);
  if (op.workTypeVersionId !== undefined && workTypeVersionId !== op.workTypeVersionId) {
    throw new PlanOpError(index, path, 'That published version does not exist here.');
  }
  if (!payload) throw new PlanOpError(index, path, 'That template does not exist here.');
  if (payload.targetType !== node.kind) {
    throw new PlanOpError(index, path, `That template creates a ${payload.targetType}.`);
  }
  const fields: Record<string, unknown> = { ...node.fields };
  const source = payload as Readonly<Record<string, unknown>>;
  for (const key of TEMPLATE_FIELD_KEYS[node.kind]) {
    const value = source[key];
    if (value !== undefined && fields[key] === undefined) fields[key] = value;
  }
  return {
    ...document,
    nodes: document.nodes.map((candidate) =>
      candidate.ref === op.ref
        ? {
            ...candidate,
            fields: fields as PlanNodeFields,
            templateId: op.templateId,
            workTypeVersionId,
            inheritedLabelIds:
              node.fields.labelIds === undefined && payload.targetType === 'task'
                ? payload.labelIds
                : candidate.inheritedLabelIds,
          }
        : candidate,
    ),
  };
}

function applyOne(
  document: PlanDocument,
  op: PlanOp,
  index: number,
  env: PlanOpEnvironment,
): PlanDocument {
  switch (op.op) {
    case 'set_title':
      // The title is a column on the plan, applied by the store; the document is unchanged.
      return document;
    case 'upsert_node':
      return applyUpsert(document, op, index);
    case 'set_fields': {
      const node = requireDraft(index, document, op.ref, `ops.${index}.ref`);
      const patch = definedEntries(op.fields);
      assertFieldsForKind(index, node.kind, patch);
      const fields = { ...node.fields, ...patch };
      if (fields.title.trim().length === 0) {
        throw new PlanOpError(index, `ops.${index}.fields.title`, 'A title is required.');
      }
      const next: PlanNode = {
        ...node,
        fields,
        inheritedLabelIds: patch['labelIds'] === undefined ? node.inheritedLabelIds : undefined,
      };
      return replaceNode(document, settleChecks(next, changedCheckFields(node, next)));
    }
    case 'move_node': {
      const node = requireDraft(index, document, op.ref, `ops.${index}.ref`);
      const next: PlanNode = { ...node, parentRef: op.parentRef };
      return replaceNode(document, settleChecks(next, changedCheckFields(node, next)));
    }
    case 'remove_node':
      return applyRemove(document, op.ref, index);
    case 'add_edge':
      return applyAddEdge(document, op, index);
    case 'remove_edge':
      return applyRemoveEdge(document, op);
    case 'clear_checks':
      return applySetChecks(document, op.ref, undefined, index);
    case 'apply_template':
      return applyTemplate(document, op, index, env);
  }
}

/** One op: Docket's own `set_checks`, or any public op. */
function applyDocumentOp(
  document: PlanDocument,
  op: PlanDocumentOp,
  index: number,
  env: PlanOpEnvironment,
): PlanDocument {
  if (op.op === 'set_checks') return applySetChecks(document, op.ref, op.checks, index);
  return applyOne(document, op, index, env);
}

/** The document with the node that has `next`'s ref replaced by `next`. */
function replaceNode(document: PlanDocument, next: PlanNode): PlanDocument {
  return {
    ...document,
    nodes: document.nodes.map((candidate) => (candidate.ref === next.ref ? next : candidate)),
  };
}

/**
 * Apply a batch of ops atomically.
 *
 * @remarks
 * Parent rules are checked once the whole batch has applied, so a tree may arrive in any order —
 * a task before the project it names, the project before its initiative, an engineering subtask
 * before the feature task it hangs from. A rejection names the op that placed or moved the
 * offending node.
 *
 * @param document - The current document; never mutated.
 * @param ops - The batch, applied in order.
 * @param env - Where template payloads come from.
 * @returns the next document, nodes parents-first.
 * @throws {PlanOpError} When any op is invalid; the input document is unchanged.
 */
export function applyPlanOps(
  document: PlanDocument,
  ops: readonly PlanDocumentOp[],
  env: PlanOpEnvironment,
): PlanDocument {
  let next = document;
  const placedBy = new Map<string, number>();
  ops.forEach((op, index) => {
    next = applyDocumentOp(next, op, index, env);
    if (op.op === 'upsert_node') placedBy.set(op.node.ref, index);
    if (op.op === 'move_node') placedBy.set(op.ref, index);
  });
  for (const node of next.nodes) {
    const index = placedBy.get(node.ref);
    if (index === undefined) continue;
    assertInitiativeRefs(index, next, node);
    assertParent(index, next, node.kind, node.parentRef, node.ref);
    assertTaskDepth(index, next, node.ref);
  }
  return { ...next, nodes: parentsFirst(next.nodes.map(withoutRepeatedParent)) };
}

/**
 * The refs plus every unconfirmed ancestor, parents first.
 *
 * @remarks
 * This is the set a commit creates: a task never lands without its project and a project never
 * lands without its initiative. Already-confirmed nodes and unknown refs are left out.
 */
export function planNodeClosure(document: PlanDocument, refs: readonly string[]): string[] {
  const wanted = new Set<string>();
  for (const ref of refs) {
    let cursor = planNode(document, ref);
    while (cursor && cursor.status !== 'confirmed') {
      wanted.add(cursor.ref);
      cursor = cursor.parentRef === null ? undefined : planNode(document, cursor.parentRef);
    }
  }
  return parentsFirst(document.nodes)
    .filter((node) => wanted.has(node.ref))
    .map((node) => node.ref);
}

/**
 * Whether a node is a task filed under another task.
 *
 * @remarks
 * Read off the document rather than off the created record so the count is the same whether the
 * parent task was created by this commit or was already confirmed on an earlier one.
 */
function isSubtask(document: PlanDocument, ref: string): boolean {
  const node = planNode(document, ref);
  if (node?.kind !== 'task' || node.parentRef === null) return false;
  return planNode(document, node.parentRef)?.kind === 'task';
}

/**
 * What a commit created, counted for the confirmation line.
 *
 * @param document - The plan document the commit ran against, for reading each node's parent.
 * @param placed - Every node the commit touched; matched nodes are not counted.
 * @returns the created records per kind, subtasks split out from tasks.
 */
export function planCommitCounts(
  document: PlanDocument,
  placed: readonly PlanPlaced[],
): PlanCommitCounts {
  const counts = { initiatives: 0, projects: 0, tasks: 0, subtasks: 0 };
  for (const entry of placed) {
    if (!entry.created) continue;
    if (entry.kind === 'initiative') counts.initiatives += 1;
    if (entry.kind === 'project') counts.projects += 1;
    if (entry.kind !== 'task') continue;
    if (isSubtask(document, entry.ref)) counts.subtasks += 1;
    else counts.tasks += 1;
  }
  return counts;
}

/** The counts the app bar shows. */
export function planCounts(document: PlanDocument): {
  projects: number;
  tasks: number;
  draft: number;
} {
  return {
    projects: document.nodes.filter((node) => node.kind === 'project').length,
    tasks: document.nodes.filter((node) => node.kind === 'task').length,
    draft: document.nodes.filter((node) => node.status === 'draft').length,
  };
}
