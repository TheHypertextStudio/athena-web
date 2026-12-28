import { describe, expect, it } from 'vitest';

import {
  PlanDraftPatch,
  type PlanDocument,
  type PlanDocumentOp,
  type PlanNodeCheck,
} from '../src/contracts/plan-draft';
import { EMPTY_PLAN_DOCUMENT, PlanOpError, applyPlanOps, planNode } from '../src/plan-draft';

const env = { templatePayload: () => undefined };

const TITLE: PlanNodeCheck = { field: 'title', note: 'The chatbot gave no title.' };
const DUE: PlanNodeCheck = { field: 'dueDate', note: 'The chatbot’s due date isn’t a date.' };
const PLACEMENT: PlanNodeCheck = { field: 'placement', note: 'Not in a project here.' };
const DEPENDENCIES: PlanNodeCheck = { field: 'dependencies', note: 'A link was dropped.' };
const KIND: PlanNodeCheck = { field: 'kind', note: 'Task or project?' };

/** A plan with two projects and two tasks, the first task carrying every check. */
function checked(checks: readonly PlanNodeCheck[] = [TITLE, DUE, PLACEMENT, DEPENDENCIES, KIND]) {
  return applyPlanOps(
    EMPTY_PLAN_DOCUMENT,
    [
      { op: 'upsert_node', node: { ref: 'i', kind: 'initiative', fields: { title: 'Launch' } } },
      {
        op: 'upsert_node',
        node: { ref: 'p1', kind: 'project', parentRef: 'i', fields: { title: 'A' } },
      },
      {
        op: 'upsert_node',
        node: { ref: 'p2', kind: 'project', parentRef: 'i', fields: { title: 'B' } },
      },
      {
        op: 'upsert_node',
        node: { ref: 't1', kind: 'task', parentRef: 'p1', fields: { title: 'Untitled task' } },
      },
      {
        op: 'upsert_node',
        node: { ref: 't2', kind: 'task', parentRef: 'p1', fields: { title: 'Two' } },
      },
      { op: 'set_checks', ref: 't1', checks },
    ],
    env,
  );
}

function fieldsOf(doc: PlanDocument, ref = 't1'): string[] {
  return (planNode(doc, ref)?.checks ?? []).map((check) => check.field);
}

function apply(doc: PlanDocument, op: PlanDocumentOp): PlanDocument {
  return applyPlanOps(doc, [op], env);
}

describe('plan node checks', () => {
  it('stores the checks set_checks names and leaves the key off nodes without any', () => {
    const doc = checked();
    expect(planNode(doc, 't1')?.checks).toEqual([TITLE, DUE, PLACEMENT, DEPENDENCIES, KIND]);
    expect(planNode(doc, 't2')).not.toHaveProperty('checks');
  });

  it('settles the title check when the title changes, and only then', () => {
    const doc = checked();
    const same = apply(doc, { op: 'set_fields', ref: 't1', fields: { title: 'Untitled task' } });
    expect(fieldsOf(same)).toContain('title');
    const renamed = apply(doc, { op: 'set_fields', ref: 't1', fields: { title: 'Write the FAQ' } });
    expect(fieldsOf(renamed)).toEqual(['dueDate', 'placement', 'dependencies', 'kind']);
  });

  it('settles the due date check when a date is set', () => {
    const doc = apply(checked(), {
      op: 'set_fields',
      ref: 't1',
      fields: { dueDate: '2027-01-08' },
    });
    expect(fieldsOf(doc)).not.toContain('dueDate');
  });

  it('settles the placement check when the task moves to another project', () => {
    const doc = apply(checked(), { op: 'move_node', ref: 't1', parentRef: 'p2' });
    expect(fieldsOf(doc)).not.toContain('placement');
  });

  it('settles the dependency check on both ends when a dependency is added or removed', () => {
    const linked = apply(checked(), { op: 'add_edge', fromRef: 't2', toRef: 't1' });
    expect(fieldsOf(linked)).not.toContain('dependencies');
    const withEdge = apply(checked([DEPENDENCIES]), { op: 'add_edge', fromRef: 't2', toRef: 't1' });
    const restored = apply(withEdge, { op: 'set_checks', ref: 't1', checks: [DEPENDENCIES] });
    const unlinked = apply(restored, { op: 'remove_edge', fromRef: 't2', toRef: 't1' });
    expect(planNode(unlinked, 't1')).not.toHaveProperty('checks');
  });

  it('keeps checks through an upsert that repeats the node’s own fields', () => {
    const doc = checked();
    const node = planNode(doc, 't1');
    const again = apply(doc, {
      op: 'upsert_node',
      node: { ref: 't1', kind: 'task', fields: node?.fields ?? { title: 'x' } },
    });
    expect(planNode(again, 't1')?.checks).toEqual(node?.checks);
  });

  it('clears every check with clear_checks, keeping the fields', () => {
    const doc = apply(checked(), { op: 'clear_checks', ref: 't1' });
    expect(planNode(doc, 't1')).not.toHaveProperty('checks');
    expect(planNode(doc, 't1')?.fields.title).toBe('Untitled task');
  });

  it('refuses clear_checks on a node that does not exist', () => {
    expect(() => apply(checked(), { op: 'clear_checks', ref: 'nope' })).toThrow(PlanOpError);
  });

  it('accepts set_checks in PlanDraftPatch and strips checks from upsert_node', () => {
    const op = { op: 'set_checks', ref: 't1', checks: [TITLE] };
    expect(PlanDraftPatch.safeParse({ revision: 0, ops: [op] }).success).toBe(true);
    const upsert = { op: 'upsert_node', node: { ref: 't2', kind: 'task', fields: {} } };
    const parsed = PlanDraftPatch.parse({
      revision: 0,
      ops: [{ ...upsert, node: { ...upsert.node, checks: [TITLE] } }],
    });
    expect(parsed.ops[0]).toEqual(upsert);
  });
});
