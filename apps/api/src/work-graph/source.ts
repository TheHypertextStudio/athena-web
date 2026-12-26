/** The workspace graph in the keyed shape the assistant view projects from. */
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import type { z } from 'zod';

import { entityHref } from '../mcp/entity-href';
import type { GraphData, GraphRelation, GraphWork } from './contract';
import { readWorkspaceGraph, type WorkGraphRows } from './workspace';

type Row<Key extends keyof z.input<typeof WorkGraphOut>> = WorkGraphRows[Key][number];

/** Where each item sits: subtasks in Tasks, Tasks in Projects or Programs, Projects in Programs. */
function placements(graph: WorkGraphRows): GraphRelation[] {
  const relations: GraphRelation[] = [];
  const contains = (source: string, target: string) =>
    relations.push({ source, target, kind: 'contains' });
  for (const task of graph.tasks) {
    if (task.projectId !== null) contains(`project:${task.projectId}`, `task:${task.id}`);
    else if (task.programId !== null) contains(`program:${task.programId}`, `task:${task.id}`);
    if (task.parentTaskId !== null) contains(`task:${task.parentTaskId}`, `task:${task.id}`);
  }
  for (const project of graph.projects) {
    if (project.programId !== null) {
      contains(`program:${project.programId}`, `project:${project.id}`);
    }
  }
  for (const initiative of graph.initiatives) {
    if (initiative.parentId !== null) {
      contains(`initiative:${initiative.parentId}`, `initiative:${initiative.id}`);
    }
  }
  return relations;
}

/** Which Initiatives a Program or Project contributes to. */
function contributions(
  kind: 'program' | 'project',
  rows: readonly (Row<'programs'> | Row<'projects'>)[],
): GraphRelation[] {
  return rows.flatMap((row) =>
    row.initiativeIds.map((id) => ({
      source: `initiative:${id}`,
      target: `${kind}:${row.id}`,
      kind: 'contributes' as const,
    })),
  );
}

/** Read live authorized nodes and relationships; denied objects never reach projection or counts. */
export async function readGraphData(orgId: string, actorId: string): Promise<GraphData> {
  const graph = await readWorkspaceGraph({ orgId, actorId, closed: true });
  const node = (
    kind: GraphWork['kind'],
    row: Pick<Row<'tasks'>, 'id' | 'category' | 'statusName'> & { priority?: string },
    title: string,
  ): GraphWork => ({
    key: `${kind}:${row.id}`,
    id: row.id,
    kind,
    title,
    status: row.statusName,
    category: row.category,
    priority: row.priority ?? 'none',
    href: entityHref(orgId, kind, row.id),
  });
  return {
    nodes: [
      ...graph.tasks.map((row) => node('task', row, row.title)),
      ...graph.projects.map((row) => node('project', row, row.name)),
      ...graph.programs.map((row) => node('program', row, row.name)),
      ...graph.initiatives.map((row) => node('initiative', row, row.name)),
    ],
    relations: [
      ...graph.dependencies.map((edge) => ({
        source: `${edge.kind}:${edge.blockingId}`,
        target: `${edge.kind}:${edge.blockedId}`,
        kind: edge.kind === 'task' ? ('task_dependency' as const) : ('project_dependency' as const),
      })),
      ...contributions('program', graph.programs),
      ...contributions('project', graph.projects),
      ...placements(graph),
    ],
  };
}
