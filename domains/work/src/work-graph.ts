/** Rules for choosing what a work graph shows, shared by the server and every client. */
import type {
  WorkGraphOut,
  WorkGraphProject,
  WorkGraphScope,
  WorkGraphTask,
} from './contracts/work-graph';

/** Whether a Task's status means there is nothing left to do on it. */
export function isClosedWork(item: Pick<WorkGraphTask, 'category'>): boolean {
  return item.category === 'completed' || item.category === 'canceled';
}

/**
 * Find the open Tasks outside a selection that still explain it.
 *
 * @remarks
 * Leaving an outside blocker out would make blocked work look free, which is the mistake this
 * function exists to prevent. The parents of everything selected come along so that a subtask is
 * never drawn without the Task it is part of.
 *
 * @param graph - The graph the selection was made from.
 * @param selected - Ids of the selected Tasks.
 * @returns ids of the extra Tasks to draw, none of which is in `selected`.
 */
export function outsideTaskIds(graph: WorkGraphOut, selected: ReadonlySet<string>): Set<string> {
  const byId = new Map(graph.tasks.map((task) => [task.id as string, task]));
  const outside = new Set<string>();
  const addParents = (id: string) => {
    let parentId = byId.get(id)?.parentTaskId ?? null;
    while (parentId !== null && byId.has(parentId) && !outside.has(parentId)) {
      if (!selected.has(parentId)) outside.add(parentId);
      parentId = byId.get(parentId)?.parentTaskId ?? null;
    }
  };
  for (const id of selected) addParents(id);
  const waiting = new Set([...selected, ...outside]);
  for (const edge of graph.dependencies) {
    if (edge.kind !== 'task' || !waiting.has(edge.blockedId) || selected.has(edge.blockingId)) {
      continue;
    }
    const blocker = byId.get(edge.blockingId);
    if (blocker === undefined || isClosedWork(blocker)) continue;
    outside.add(blocker.id);
    addParents(blocker.id);
  }
  return outside;
}

/**
 * Narrow a workspace's graph to one Initiative, Program or Project.
 *
 * @remarks
 * A Project's own scope ignores a Program or Initiative it belongs to. A Program's scope includes
 * its Projects. An Initiative's scope includes the Initiatives nested under it, and the Programs and
 * Projects that contribute to any of them.
 *
 * @param graph - The whole workspace's graph.
 * @param scope - What to keep, or undefined for everything.
 * @returns the graph with outside blockers marked `outside`.
 */
export function scopeWorkGraph(
  graph: WorkGraphOut,
  scope: WorkGraphScope | undefined,
): WorkGraphOut {
  if (scope === undefined) return graph;
  const members = scopeMembers(graph, scope);
  const selected = new Set<string>(
    graph.tasks
      .filter(
        (task) =>
          (task.projectId !== null && members.projects.has(task.projectId)) ||
          (task.programId !== null && members.programs.has(task.programId)),
      )
      .map((task) => task.id),
  );
  const outside = outsideTaskIds(graph, selected);
  const tasks = graph.tasks
    .filter((task) => selected.has(task.id) || outside.has(task.id))
    .map((task) => ({ ...task, outside: outside.has(task.id) }));
  const projectIds = new Set<string>(members.projects);
  for (const edge of graph.dependencies) {
    if (edge.kind === 'project' && members.projects.has(edge.blockedId)) {
      projectIds.add(edge.blockingId);
    }
  }
  for (const task of tasks) if (task.projectId !== null) projectIds.add(task.projectId);
  return keepReferenced(graph, tasks, projectIds, members);
}

/**
 * Leave out Tasks and Projects with nothing left to do.
 *
 * @remarks
 * A closed Project stays while it still holds an open Task, because that Task would otherwise have
 * nowhere to be drawn. Task counts on Projects keep counting completed Tasks.
 */
export function withoutClosedWork(graph: WorkGraphOut): WorkGraphOut {
  const open = graph.tasks.filter((task) => !isClosedWork(task));
  const ids = new Set<string>(open.map((task) => task.id));
  const busy = new Set(open.map((task) => task.projectId));
  return narrowWorkGraph(graph, {
    tasks: open.map((task) =>
      task.parentTaskId === null || ids.has(task.parentTaskId)
        ? task
        : { ...task, parentTaskId: null },
    ),
    projectIds: new Set(
      graph.projects
        .filter((project) => !isClosedWork(project) || busy.has(project.id))
        .map((project) => project.id),
    ),
  });
}

/** The part of a graph to keep. */
export interface WorkGraphPart {
  readonly tasks: WorkGraphOut['tasks'];
  readonly projectIds: ReadonlySet<string>;
}

/** Keep some Tasks and Projects, with only what they refer to and the dependencies between them. */
export function narrowWorkGraph(graph: WorkGraphOut, part: WorkGraphPart): WorkGraphOut {
  const none: ReadonlySet<string> = new Set<string>();
  const members = { initiatives: none, programs: none, projects: none };
  return keepReferenced(graph, part.tasks, part.projectIds, members);
}

/** The Initiative and every Initiative nested under it. */
function initiativeFamily(graph: WorkGraphOut, rootId: string): ReadonlySet<string> {
  const family = new Set([rootId]);
  let size = 0;
  while (size !== family.size) {
    size = family.size;
    for (const item of graph.initiatives) {
      if (item.parentId !== null && family.has(item.parentId)) family.add(item.id);
    }
  }
  return family;
}

/** The containers a scope covers. Tasks are in scope when one of these holds them. */
interface ScopeMembers {
  readonly initiatives: ReadonlySet<string>;
  readonly programs: ReadonlySet<string>;
  readonly projects: ReadonlySet<string>;
}

function scopeMembers(graph: WorkGraphOut, scope: WorkGraphScope): ScopeMembers {
  const none: ReadonlySet<string> = new Set<string>();
  if (scope.kind === 'project') {
    return { initiatives: none, programs: none, projects: new Set([scope.id]) };
  }
  const initiatives = scope.kind === 'initiative' ? initiativeFamily(graph, scope.id) : none;
  const contributes = (ids: readonly string[]) => ids.some((id) => initiatives.has(id));
  const programs =
    scope.kind === 'program'
      ? new Set<string>([scope.id])
      : new Set<string>(
          graph.programs.filter((p) => contributes(p.initiativeIds)).map((p) => p.id),
        );
  const inScope = (project: WorkGraphProject) =>
    contributes(project.initiativeIds) ||
    (project.programId !== null && programs.has(project.programId));
  return {
    initiatives,
    programs,
    projects: new Set(graph.projects.filter(inScope).map((project) => project.id)),
  };
}

/** Keep only the containers, types and dependencies that the chosen Tasks and Projects refer to. */
function keepReferenced(
  graph: WorkGraphOut,
  tasks: WorkGraphOut['tasks'],
  projectIds: ReadonlySet<string>,
  members: ScopeMembers,
): WorkGraphOut {
  const taskIds = new Set<string>(tasks.map((task) => task.id));
  const projects = graph.projects.filter((project) => projectIds.has(project.id));
  const programIds = new Set<string>(members.programs);
  for (const item of [...tasks, ...projects]) {
    if (item.programId !== null) programIds.add(item.programId);
  }
  const programs = graph.programs.filter((program) => programIds.has(program.id));
  const initiativeIds = new Set<string>(members.initiatives);
  for (const item of [...projects, ...programs]) {
    for (const id of item.initiativeIds) initiativeIds.add(id);
  }
  const initiatives = graph.initiatives.filter((item) => initiativeIds.has(item.id));
  const typeIds = new Set<string>(
    [...tasks, ...projects, ...programs, ...initiatives].map((item) => item.workTypeId),
  );
  return {
    tasks,
    projects,
    programs,
    initiatives,
    milestones: graph.milestones.filter((item) => projectIds.has(item.projectId)),
    workTypes: graph.workTypes.filter((type) => typeIds.has(type.id)),
    dependencies: graph.dependencies.filter((edge) => {
      const ids = edge.kind === 'task' ? taskIds : projectIds;
      return ids.has(edge.blockingId) && ids.has(edge.blockedId);
    }),
  };
}
