import { describe, expect, it } from 'vitest';

import type { PlanDocument, PlanNode } from '@docket/work/plan-draft-contract';

import { parentsOfCheckedTasks } from '../../src/components/plan-canvas/plan-panel-support';

function node(ref: string, overrides: Partial<PlanNode>): PlanNode {
  return {
    ref,
    kind: 'task',
    parentRef: null,
    initiativeRefs: [],
    initiativeIds: [],
    fields: { title: ref },
    templateId: null,
    status: 'draft',
    objectId: null,
    ...overrides,
  };
}

const CHECKS = [{ field: 'title' as const, note: 'The chatbot gave no title.' }];

describe('parentsOfCheckedTasks', () => {
  it('opens the containers whose draft tasks or subtasks need attention, and no others', () => {
    const document: PlanDocument = {
      nodes: [
        node('i', { kind: 'initiative' }),
        node('p1', { kind: 'project', parentRef: 'i' }),
        node('p2', { kind: 'project', parentRef: 'i' }),
        node('p3', { kind: 'project', parentRef: 'i', checks: CHECKS }),
        node('p4', { kind: 'project', parentRef: 'i' }),
        node('t1', { parentRef: 'p1', checks: CHECKS }),
        node('t2', { parentRef: 'p2' }),
        node('t3', { parentRef: 'p4' }),
        node('s3', { parentRef: 't3', checks: CHECKS }),
        node('t4', { parentRef: 'p2', status: 'confirmed', objectId: 'tsk_4', checks: CHECKS }),
      ],
      edges: [],
    };
    expect([...parentsOfCheckedTasks(document)].sort()).toEqual(['p1', 'p4']);
  });
});
