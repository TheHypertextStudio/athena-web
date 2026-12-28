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
  PlanDocument,
  PlanDocumentOp,
  PlanEdge,
  PlanEdgeKind,
  PlanNode,
  PlanNodeCheck,
  PlanNodeFields,
  PlanNodeKind,
  PlanOp,
} from './contracts/plan-draft';
import {
  TEMPLATE_FIELD_KEYS,
  assertFieldsForKind,
  assertTaskDateWindow,
  mergeFields,
} from './plan-draft-fields';
import { parentsFirst } from './plan-draft-summary';
export { planCommitCounts, planCounts, planNodeClosure } from './plan-draft-summary';
import type { TemplateDraft } from './contracts/template';
import {
  PlanOpError,
  assertInitiativeRefs,
  assertMilestoneRef,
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

function assertInitiativeMembershipAllowed(
  op: Extract<PlanOp, { op: 'upsert_node' }>,
  index: number,
): void {
  if (op.node.kind === 'project' || op.node.kind === 'program') return;
  for (const key of ['initiativeRefs', 'initiativeIds'] as const) {
    if ((op.node[key] ?? []).length > 0) {
      throw new PlanOpError(
        index,
        `ops.${index}.node.${key}`,
        'Only a project or program joins initiatives.',
      );
    }
  }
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
  assertInitiativeMembershipAllowed(op, index);
}

/**
 * Give a project or program that names initiatives but no parent the first of them as its parent.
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
    fields: mergeFields({ title: node.fields.title ?? '' }, node.fields),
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
    fields: mergeFields(base.fields, node.fields),
    templateId: supplied(node.templateId, base.templateId),
    workTypeVersionId:
      node.workTypeVersionId !== undefined
        ? (node.workTypeVersionId ?? undefined)
        : node.templateId === undefined || node.templateId === base.templateId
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
        ...(node.fields.milestoneRef !== undefined &&
        node.fields.milestoneRef !== null &&
        gone.has(node.fields.milestoneRef)
          ? { fields: { ...node.fields, milestoneRef: null } }
          : {}),
      })),
    edges: document.edges.filter((edge) => !gone.has(edge.fromRef) && !gone.has(edge.toRef)),
  };
}

function edgeEndpoints(kind: PlanEdgeKind, fromRef: string, toRef: string): [string, string] {
  return kind === 'relates_to' && toRef < fromRef ? [toRef, fromRef] : [fromRef, toRef];
}

function assertEdgePair(
  index: number,
  kind: PlanEdgeKind,
  from: PlanNodeKind,
  to: PlanNodeKind,
): void {
  const path = `ops.${index}.toRef`;
  if (kind === 'blocks' && (from !== to || (from !== 'project' && from !== 'task'))) {
    throw new PlanOpError(index, path, 'Dependencies join two projects or two tasks.');
  }
  if (kind === 'relates_to' && (from !== 'task' || to !== 'task')) {
    throw new PlanOpError(index, path, 'Related links join two tasks.');
  }
  if (kind === 'nested_under' && (from !== 'initiative' || to !== 'initiative')) {
    throw new PlanOpError(index, path, 'Nesting joins two initiatives.');
  }
}

function assertEdgeKinds(index: number, kind: PlanEdgeKind, from: PlanNode, to: PlanNode): void {
  const path = `ops.${index}.toRef`;
  if (from.ref === to.ref) throw new PlanOpError(index, path, 'A node cannot link to itself.');
  if (from.status === 'confirmed' && to.status === 'confirmed') {
    throw new PlanOpError(index, path, 'Both are already created; link them in the workspace.');
  }
  assertEdgePair(index, kind, from.kind, to.kind);
}

function applyAddEdge(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'add_edge' }>,
  index: number,
): PlanDocument {
  const kind: PlanEdgeKind = op.kind ?? 'blocks';
  const from = requireNode(index, document, op.fromRef, `ops.${index}.fromRef`);
  const to = requireNode(index, document, op.toRef, `ops.${index}.toRef`);
  assertEdgeKinds(index, kind, from, to);
  const [fromRef, toRef] = edgeEndpoints(kind, op.fromRef, op.toRef);
  if (
    document.edges.some(
      (edge) => edge.kind === kind && edge.fromRef === fromRef && edge.toRef === toRef,
    )
  ) {
    return document;
  }
  if (kind !== 'relates_to' && reaches(document, toRef, fromRef, kind)) {
    throw new PlanOpError(
      index,
      `ops.${index}.toRef`,
      kind === 'blocks'
        ? 'That dependency would make a cycle.'
        : 'That nesting would make a cycle.',
    );
  }
  const existingEdges: PlanEdge[] =
    kind === 'nested_under'
      ? document.edges.filter((edge) => !(edge.kind === 'nested_under' && edge.fromRef === fromRef))
      : document.edges;
  return settleDependencyChecks(
    {
      ...document,
      edges: [...existingEdges, { fromRef, toRef, kind }],
    },
    [fromRef, toRef],
  );
}

function applyRemoveEdge(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'remove_edge' }>,
): PlanDocument {
  const kind: PlanEdgeKind = op.kind ?? 'blocks';
  const [fromRef, toRef] = edgeEndpoints(kind, op.fromRef, op.toRef);
  const edges = document.edges.filter(
    (edge) => !(edge.kind === kind && edge.fromRef === fromRef && edge.toRef === toRef),
  );
  if (edges.length === document.edges.length) return document;
  return settleDependencyChecks({ ...document, edges }, [fromRef, toRef]);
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
    const targetKey = node.kind === 'task' && key === 'state' ? 'status' : key;
    const value = source[key];
    if (value !== undefined && fields[targetKey] === undefined) fields[targetKey] = value;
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

function applySetFields(
  document: PlanDocument,
  op: Extract<PlanOp, { op: 'set_fields' }>,
  index: number,
): PlanDocument {
  const node = requireDraft(index, document, op.ref, `ops.${index}.ref`);
  const patch = definedEntries(op.fields);
  assertFieldsForKind(index, node.kind, patch);
  const fields = mergeFields(node.fields, patch);
  if (fields.title.trim().length === 0) {
    throw new PlanOpError(index, `ops.${index}.fields.title`, 'A title is required.');
  }
  const next: PlanNode = {
    ...node,
    fields,
    inheritedLabelIds: patch['labelIds'] === undefined ? node.inheritedLabelIds : undefined,
  };
  assertTaskDateWindow(index, next);
  return replaceNode(document, settleChecks(next, changedCheckFields(node, next)));
}

function applyOne(
  document: PlanDocument,
  op: PlanOp,
  index: number,
  env: PlanOpEnvironment,
): PlanDocument {
  switch (op.op) {
    case 'set_title':
      return document;
    case 'upsert_node':
      return applyUpsert(document, op, index);
    case 'set_fields':
      return applySetFields(document, op, index);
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
    case 'set_checks':
      return applySetChecks(
        document,
        op.ref,
        op.checks.length === 0 ? undefined : [...op.checks],
        index,
      );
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
    assertTaskDateWindow(index, node);
    assertInitiativeRefs(index, next, node);
    assertMilestoneRef(index, next, node);
    assertParent(index, next, node.kind, node.parentRef, node.ref);
    assertTaskDepth(index, next, node.ref);
  }
  return { ...next, nodes: parentsFirst(next.nodes.map(withoutRepeatedParent)) };
}
