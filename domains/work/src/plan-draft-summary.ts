/**
 * `domains/work/src/plan-draft-summary.ts` — closure and count projections over a plan document.
 */
import type { PlanCommitCounts, PlanDocument, PlanNode, PlanPlaced } from './contracts/plan-draft';
import { planNode } from './plan-draft-rules';

/** Order nodes so every parent precedes its children, keeping source order otherwise. */
export function parentsFirst(nodes: readonly PlanNode[]): PlanNode[] {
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

/**
 * The refs plus every unconfirmed ancestor, parents first.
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

function isSubtask(document: PlanDocument, ref: string): boolean {
  const node = planNode(document, ref);
  if (node?.kind !== 'task' || node.parentRef === null) return false;
  return planNode(document, node.parentRef)?.kind === 'task';
}

interface MutableCommitCounts {
  initiatives: number;
  programs: number;
  projects: number;
  milestones: number;
  tasks: number;
  subtasks: number;
}

function bumpCommitCount(
  counts: MutableCommitCounts,
  document: PlanDocument,
  entry: PlanPlaced,
): void {
  switch (entry.kind) {
    case 'initiative':
      counts.initiatives += 1;
      break;
    case 'program':
      counts.programs += 1;
      break;
    case 'project':
      counts.projects += 1;
      break;
    case 'milestone':
      counts.milestones += 1;
      break;
    case 'task':
      if (isSubtask(document, entry.ref)) counts.subtasks += 1;
      else counts.tasks += 1;
      break;
  }
}

/**
 * What a commit created, counted for the confirmation line.
 */
export function planCommitCounts(
  document: PlanDocument,
  placed: readonly PlanPlaced[],
): PlanCommitCounts {
  const counts = { initiatives: 0, programs: 0, projects: 0, milestones: 0, tasks: 0, subtasks: 0 };
  for (const entry of placed) {
    if (entry.created) bumpCommitCount(counts, document, entry);
  }
  return counts;
}

/** The counts the app bar and MCP tools show. */
export function planCounts(document: PlanDocument): {
  initiatives: number;
  programs: number;
  projects: number;
  milestones: number;
  tasks: number;
  draft: number;
} {
  return {
    initiatives: document.nodes.filter((node) => node.kind === 'initiative').length,
    programs: document.nodes.filter((node) => node.kind === 'program').length,
    projects: document.nodes.filter((node) => node.kind === 'project').length,
    milestones: document.nodes.filter((node) => node.kind === 'milestone').length,
    tasks: document.nodes.filter((node) => node.kind === 'task').length,
    draft: document.nodes.filter((node) => node.status === 'draft').length,
  };
}
