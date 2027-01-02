'use client';

/** Read a workspace's graph, and change what blocks what on it. */
import { InitiativeId, ProjectId, TaskId } from '@docket/work/ids';
import { isClosedWork } from '@docket/work/work-graph';
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import { useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { optimisticPatch, queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';

import { workGraphDef } from './work-graph-def';

/** One dependency between two Tasks. */
export interface TaskDependency {
  readonly blockingId: string;
  readonly blockedId: string;
}

/**
 * Read the whole workspace's graph.
 *
 * @remarks
 * Scope, filters and grouping are applied on the device, so changing them needs no request and works
 * offline.
 *
 * @param orgId - The workspace.
 * @param closed - Whether to include completed and canceled Tasks.
 */
export function useWorkGraph(orgId: string, closed: boolean) {
  return useApiQuery(workGraphDef(orgId, closed));
}

/** The writes the graph offers. */
export interface DependencyWrites {
  readonly add: (dependency: TaskDependency) => void;
  readonly remove: (dependency: TaskDependency) => void;
  /** Choose which of a Project's Initiatives the graph shows it under. */
  readonly chooseInitiative: (choice: InitiativeChoice) => void;
}

/** A Project and the Initiative it is to be shown under. */
export interface InitiativeChoice {
  readonly projectId: string;
  readonly initiativeId: string;
}

/**
 * Add and remove Task dependencies, showing each change before the server answers.
 *
 * @param orgId - The workspace.
 * @param closed - The same value given to {@link useWorkGraph}, so the graph on screen is changed.
 */
export function useDependencyWrites(orgId: string, closed: boolean): DependencyWrites {
  const queryClient = useQueryClient();
  const key = workGraphDef(orgId, closed).queryKey;
  const patch = (change: (graph: WorkGraphOut) => WorkGraphOut): Rollback =>
    optimisticPatch<WorkGraphOut | undefined>(queryClient, key, (graph) =>
      graph === undefined ? graph : change(graph),
    );
  const invalidateKeys = [queryKeys.taskGraphs(orgId), queryKeys.tasks(orgId)];
  const add = useApiMutation<unknown, TaskDependency, Rollback>({
    mutationFn: ({ blockingId, blockedId }) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].tasks[':id'].dependencies.$post({
            param: { orgId, id: blockedId },
            json: { blockingTaskId: TaskId.parse(blockingId) },
          }),
        'Could not add the dependency.',
      ),
    onMutate: (dependency) => patch((graph) => withDependency(graph, dependency)),
    onError: (_error, _dependency, context) => context?.rollback(),
    invalidateKeys,
    failureTitle: 'Could not add the dependency.',
  });
  const remove = useApiMutation<unknown, TaskDependency, Rollback>({
    mutationFn: ({ blockingId, blockedId }) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].tasks[':id'].dependencies[':depId'].$delete({
            param: { orgId, id: blockedId, depId: blockingId },
          }),
        'Could not remove the dependency.',
      ),
    onMutate: (dependency) => patch((graph) => withoutDependency(graph, dependency)),
    onError: (_error, _dependency, context) => context?.rollback(),
    invalidateKeys,
    failureTitle: 'Could not remove the dependency.',
  });
  const choose = useApiMutation<unknown, InitiativeChoice, Rollback>({
    mutationFn: ({ projectId, initiativeId }) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['work-graph'].projects[':projectId']['main-initiative'].$put({
            param: { orgId, projectId: ProjectId.parse(projectId) },
            json: { initiativeId: InitiativeId.parse(initiativeId) },
          }),
        'Could not change which initiative shows this project.',
      ),
    onMutate: (choice) => patch((graph) => withMainInitiative(graph, choice)),
    onError: (_error, _choice, context) => context?.rollback(),
    invalidateKeys,
    failureTitle: 'Could not change which initiative shows this project.',
  });
  return { add: add.mutate, remove: remove.mutate, chooseInitiative: choose.mutate };
}

/** Undoes an optimistic change. */
interface Rollback {
  readonly rollback: () => void;
}

const isSame = (dependency: TaskDependency) => (edge: WorkGraphOut['dependencies'][number]) =>
  edge.kind === 'task' &&
  edge.blockingId === dependency.blockingId &&
  edge.blockedId === dependency.blockedId;

/** The graph with one more dependency. The blocked Task is marked at once. */
function withDependency(graph: WorkGraphOut, dependency: TaskDependency): WorkGraphOut {
  if (graph.dependencies.some(isSame(dependency))) return graph;
  return {
    ...graph,
    tasks: graph.tasks.map((task) =>
      task.id === dependency.blockedId ? { ...task, blocked: true } : task,
    ),
    dependencies: [
      ...graph.dependencies,
      {
        kind: 'task',
        blockingId: TaskId.parse(dependency.blockingId),
        blockedId: TaskId.parse(dependency.blockedId),
      },
    ],
  };
}

/** Whether a Task still waits on an open Task, or is part of one that does. */
function stillBlocked(graph: WorkGraphOut, blockedId: string): boolean {
  const byId = new Map(graph.tasks.map((task) => [task.id as string, task]));
  const parentId = byId.get(blockedId)?.parentTaskId;
  if (parentId && byId.get(parentId)?.blocked === true) return true;
  return graph.dependencies.some((edge) => {
    const blocker = byId.get(edge.blockingId);
    return edge.blockedId === blockedId && blocker !== undefined && !isClosedWork(blocker);
  });
}

/** The graph with one dependency fewer. The Task is freed at once when that was its last blocker. */
function withoutDependency(graph: WorkGraphOut, dependency: TaskDependency): WorkGraphOut {
  const next = {
    ...graph,
    dependencies: graph.dependencies.filter((edge) => !isSame(dependency)(edge)),
  };
  if (stillBlocked(next, dependency.blockedId)) return next;
  return {
    ...next,
    tasks: next.tasks.map((task) =>
      task.id === dependency.blockedId ? { ...task, blocked: false } : task,
    ),
  };
}

/** The graph with one Project's chosen Initiative first. */
function withMainInitiative(graph: WorkGraphOut, choice: InitiativeChoice): WorkGraphOut {
  return {
    ...graph,
    projects: graph.projects.map((project) => {
      if (project.id !== choice.projectId) return project;
      const chosen = project.initiativeIds.filter((id) => id === choice.initiativeId);
      const others = project.initiativeIds.filter((id) => id !== choice.initiativeId);
      return { ...project, initiativeIds: [...chosen, ...others] };
    }),
  };
}
