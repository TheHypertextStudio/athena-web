/**
 * Turn a workspace's work into the boxes and lines of one view of it.
 *
 * @remarks
 * Everything here is a pure function of the data, the scope, the filters and the grouping. Positions
 * come later, from `@docket/work/work-graph-map`.
 */
import { isClosedWork, outsideTaskIds } from '@docket/work/work-graph';
import type { GraphLink } from '@docket/work/work-graph-arrange';
import type {
  WorkGraphOut,
  WorkGraphProject,
  WorkGraphScope,
  WorkGraphTask,
} from '@docket/work/work-graph-contract';
import type { MapInput } from '@docket/work/work-graph-map';

import {
  EMPTY_GROUP_ID,
  filterRows,
  labelForValue,
  type ViewFilterTerm,
} from '@docket/work/view-fields';

import { UNSET, type WorkGraphField, type WorkGraphRow } from './catalog';

/** A group or a container on the graph, before it has a place. */
export interface GraphBoxInfo {
  readonly id: string;
  readonly title: string;
  /** The page this box stands for, or null when it stands for a value such as a status. */
  readonly href: string | null;
  readonly project: WorkGraphProject | null;
  /** Ids of the Tasks inside, leaving out those drawn only because they block others. */
  readonly taskIds: readonly string[];
  readonly total: number;
  readonly completed: number;
  /** The other Initiatives this Project belongs to. It is drawn once, and its box names them. */
  readonly alsoIn?: readonly string[];
}

/** What blocks each Task, and what each Task blocks, among the Tasks drawn. */
export interface GraphLinksOf {
  readonly before: ReadonlyMap<string, readonly string[]>;
  readonly after: ReadonlyMap<string, readonly string[]>;
}

/** One view of the work, ready to lay out and draw. */
export interface WorkGraphModel {
  readonly map: Omit<MapInput, 'view'>;
  readonly tasks: ReadonlyMap<string, WorkGraphTask>;
  readonly boxes: ReadonlyMap<string, GraphBoxInfo>;
  readonly links: GraphLinksOf;
  /** Tasks the filters would hide, kept because they block or contain work that is shown. */
  readonly outside: ReadonlySet<string>;
}

/** Which part of the work to draw and how to divide it. */
export interface WorkGraphView {
  readonly filters: readonly ViewFilterTerm[];
  readonly search: string;
  /** The field to divide by, or null for Projects with nothing around them. */
  readonly groupBy: WorkGraphField | null;
  /** Show only this Task and everything it depends on or holds back. */
  readonly focusTaskId: string | null;
}

/** Follow links from one Task as far as they go. */
export function linkedChain(
  start: string,
  next: ReadonlyMap<string, readonly string[]>,
): ReadonlySet<string> {
  const found = new Set<string>();
  const waiting = [start];
  for (let id = waiting.pop(); id !== undefined; id = waiting.pop()) {
    for (const other of next.get(id) ?? []) {
      if (found.has(other) || other === start) continue;
      found.add(other);
      waiting.push(other);
    }
  }
  return found;
}

/** The Tasks still open that block a Task directly. */
export function openBlockers(model: WorkGraphModel, taskId: string): readonly WorkGraphTask[] {
  return (model.links.before.get(taskId) ?? []).flatMap((id) => {
    const task = model.tasks.get(id);
    const open =
      task !== undefined && task.category !== 'completed' && task.category !== 'canceled';
    return open ? [task] : [];
  });
}

/** Count the open Tasks that wait for each Task. Tasks that nothing waits for are left out. */
export function countWaiting(graph: WorkGraphOut): ReadonlyMap<string, number> {
  const open = new Set<string>(
    graph.tasks.filter((task) => !isClosedWork(task)).map((task) => task.id),
  );
  const waiting = new Map<string, number>();
  for (const { kind, blockingId, blockedId } of graph.dependencies) {
    if (kind !== 'task' || !open.has(blockedId)) continue;
    waiting.set(blockingId, (waiting.get(blockingId) ?? 0) + 1);
  }
  return waiting;
}

/** The boxes on one side of a box, from Project dependencies and from the Tasks inside. */
export function boxNeighbours(
  model: WorkGraphModel,
  box: GraphBoxInfo,
  side: keyof GraphLinksOf,
): readonly GraphBoxInfo[] {
  const inside = new Set(box.taskIds);
  const holder = new Map(model.map.tasks.map((task) => [task.id, task.containerId]));
  const found = new Set<string>();
  for (const id of inside) {
    for (const other of model.links[side].get(id) ?? []) {
      const container = holder.get(other);
      if (!inside.has(other) && container !== undefined) found.add(container);
    }
  }
  for (const link of model.map.containerLinks) {
    if (side === 'before' && link.to === box.id) found.add(link.from);
    if (side === 'after' && link.from === box.id) found.add(link.to);
  }
  found.delete(box.id);
  return [...found].flatMap((id) => model.boxes.get(id) ?? []);
}

/** Where a Task or Project goes: its container, and the group around that container. */
interface Placement {
  readonly id: string;
  readonly title: string;
  readonly href: string | null;
  readonly project: WorkGraphProject | null;
  readonly group: Pick<GraphBoxInfo, 'id' | 'title' | 'href'> | null;
  readonly alsoIn?: readonly string[];
}

function linksBetween(links: readonly GraphLink[]): GraphLinksOf {
  const before = new Map<string, string[]>();
  const after = new Map<string, string[]>();
  const add = (map: Map<string, string[]>, key: string, value: string) => {
    const list = map.get(key);
    if (list) list.push(value);
    else map.set(key, [value]);
  };
  for (const { from, to } of links) {
    add(before, to, from);
    add(after, from, to);
  }
  return { before, after };
}

const taskLinksIn = (graph: WorkGraphOut): GraphLink[] =>
  graph.dependencies
    .filter((edge) => edge.kind === 'task')
    .map((edge) => ({ from: edge.blockingId, to: edge.blockedId }));

const FIELD_PAGES: Readonly<Record<string, string>> = {
  initiative: 'initiatives',
  program: 'programs',
  team: 'teams',
};

const PROJECT_BOX = 'project:';

/** The id of the box that stands for a Project. */
export function projectBoxId(projectId: string): string {
  return `${PROJECT_BOX}${projectId}`;
}

/** A Task, its subtasks, and every Task before or after any of them. */
export function focusChain(graph: WorkGraphOut, taskId: string): ReadonlySet<string> {
  const links = linksBetween(taskLinksIn(graph));
  const subtasks = linksBetween(
    graph.tasks.flatMap((task) =>
      task.parentTaskId === null ? [] : [{ from: task.parentTaskId, to: task.id }],
    ),
  ).after;
  const family = [taskId, ...linkedChain(taskId, subtasks)];
  return new Set(
    family.flatMap((id) => [id, ...linkedChain(id, links.before), ...linkedChain(id, links.after)]),
  );
}

/** What {@link buildWorkGraphModel} reads. */
export interface WorkGraphModelInput {
  readonly orgId: string;
  /** The graph, already narrowed to its scope. */
  readonly graph: WorkGraphOut;
  readonly catalog: readonly WorkGraphField[];
  readonly view: WorkGraphView;
  /** What the graph was narrowed to. */
  readonly scope: WorkGraphScope | undefined;
}

/**
 * Build one view of the work.
 *
 * @param input - The data and the view of it. See {@link WorkGraphModelInput}.
 * @returns the boxes, Tasks and lines to draw.
 */
export function buildWorkGraphModel({
  orgId,
  graph,
  catalog,
  view,
  scope,
}: WorkGraphModelInput): WorkGraphModel {
  const rows = selectRows(graph, view, catalog);
  const selected = new Set<string>(rows.flatMap((row) => (row.task ? [row.task.id] : [])));
  const outside = outsideTaskIds(graph, selected);
  const prefer = new Set([...wantedValues(view), ...(scope === undefined ? [] : [scope.id])]);
  const tasks = graph.tasks.filter((task) => selected.has(task.id) || outside.has(task.id));
  const builder = new BoxBuilder();
  // Inside one Project, work from elsewhere keeps its own Project's box instead of joining a milestone.
  const isElsewhere = (row: WorkGraphRow) =>
    scope?.kind === 'project' && row.project?.id !== scope.id;
  const place = (row: WorkGraphRow): Placement => {
    const placement = placeRow(row, isElsewhere(row) ? null : view.groupBy, orgId, prefer);
    return { ...placement, alsoIn: otherInitiatives(graph, placement, scope) };
  };
  const boxOf = placeTasks(graph, tasks, builder, place);
  for (const row of rows) {
    const placement = row.task === null ? place(row) : boxOf.get(row.task.id);
    if (placement === undefined) continue;
    if (row.task === null) builder.place(placement);
    else builder.count(placement, row.task);
  }
  const taskLinks = taskLinksIn(graph).filter(({ from, to }) => boxOf.has(from) && boxOf.has(to));
  const whole = view.filters.length === 0 && view.search === '' && view.focusTaskId === null;
  return {
    map: {
      tasks: tasks.flatMap((task) => {
        const box = boxOf.get(task.id);
        return box ? [{ id: task.id, parentId: task.parentTaskId, containerId: box.id }] : [];
      }),
      containers: orderedContainers(builder, view.groupBy),
      taskLinks,
      containerLinks: projectLinks(graph, builder),
      lanes: view.groupBy?.lanes === true,
    },
    tasks: new Map(tasks.map((task) => [task.id as string, task])),
    boxes: builder.finish(whole),
    links: linksBetween(taskLinks),
    outside,
  };
}

/** The Initiatives of a Project other than the one it is being looked at in. */
function otherInitiatives(
  graph: WorkGraphOut,
  { project, group }: Placement,
  scope: WorkGraphScope | undefined,
): readonly string[] {
  const shown = group?.id.startsWith('initiative:')
    ? group.id.slice('initiative:'.length)
    : scope?.kind === 'initiative'
      ? scope.id
      : null;
  if (project === null || shown === null) return [];
  return project.initiativeIds
    .filter((id) => id !== shown)
    .flatMap((id) => graph.initiatives.find((initiative) => initiative.id === id)?.name ?? []);
}

/** Decide which box a row belongs in. */
function placeRow(
  row: WorkGraphRow,
  field: WorkGraphField | null,
  orgId: string,
  prefer: ReadonlySet<string>,
): Placement {
  const valueBox = (of: WorkGraphField): Pick<GraphBoxInfo, 'id' | 'title' | 'href'> => {
    // A Project in several Initiatives is drawn once, in the one being filtered for if there is one.
    const value =
      of.values?.(row).find((candidate) => prefer.has(candidate)) ??
      String(of.accessor(row) ?? UNSET);
    const page = FIELD_PAGES[of.key];
    const named = value !== UNSET && value !== EMPTY_GROUP_ID;
    return {
      id: `${of.key}:${value}`,
      title: labelForValue(of, value),
      href: named && page !== undefined ? `/orgs/${orgId}/${page}/${value}` : null,
    };
  };
  if (field?.divides === 'task') return { ...valueBox(field), project: null, group: null };
  const group = field === null ? null : valueBox(field);
  const { project } = row;
  if (project === null) {
    return {
      id: `${PROJECT_BOX}${UNSET}${group === null ? '' : `:${group.id}`}`,
      title: 'No project',
      href: null,
      project,
      group,
    };
  }
  return {
    id: projectBoxId(project.id),
    title: project.name,
    href: `/orgs/${orgId}/projects/${project.id}`,
    project,
    group,
  };
}

/** Keep the rows that match the filters and the search, and the focused Task's chain. */
function selectRows(
  graph: WorkGraphOut,
  view: WorkGraphView,
  catalog: readonly WorkGraphField[],
): readonly WorkGraphRow[] {
  const projects = new Map(graph.projects.map((project) => [project.id as string, project]));
  const busy = new Set(graph.tasks.map((task) => task.projectId));
  const rows: WorkGraphRow[] = [
    ...graph.tasks
      .filter((task) => !task.outside)
      .map((task) => ({
        task,
        project: task.projectId === null ? null : (projects.get(task.projectId) ?? null),
      })),
    ...graph.projects
      .filter((project) => !busy.has(project.id))
      .map((project) => ({ task: null, project })),
  ];
  const needle = view.search.trim().toLowerCase();
  const focus = view.focusTaskId === null ? null : focusChain(graph, view.focusTaskId);
  return filterRows(rows, view.filters, catalog).filter((row) => {
    if (focus !== null && (row.task === null || !focus.has(row.task.id))) return false;
    if (needle.length === 0) return true;
    return (row.task?.title ?? row.project?.name ?? '').toLowerCase().includes(needle);
  });
}

/** Collects boxes while Tasks are placed in them. */
class BoxBuilder {
  readonly containers = new Map<string, Placement>();
  readonly groups = new Map<string, Pick<GraphBoxInfo, 'id' | 'title' | 'href'>>();
  private readonly tasksIn = new Map<string, string[]>();
  private readonly closedIn = new Map<string, number>();
  private readonly drawn = new Set<string>();

  place(placement: Placement): void {
    if (!this.containers.has(placement.id)) this.containers.set(placement.id, placement);
    if (placement.group !== null && !this.groups.has(placement.group.id)) {
      this.groups.set(placement.group.id, placement.group);
    }
  }

  /** Note that a box has a Task drawn in it, selected or not. */
  draw(placement: Placement): void {
    this.place(placement);
    this.drawn.add(placement.id);
  }

  count(placement: Placement, task: WorkGraphTask): void {
    const container = this.containers.get(placement.id) ?? placement;
    for (const id of [container.id, ...(container.group === null ? [] : [container.group.id])]) {
      const list = this.tasksIn.get(id);
      if (list) list.push(task.id);
      else this.tasksIn.set(id, [task.id]);
      if (task.category === 'completed') this.closedIn.set(id, (this.closedIn.get(id) ?? 0) + 1);
    }
  }

  /**
   * Describe every box.
   *
   * @param whole - True when no filter is hiding Tasks, so a Project may report its full progress.
   */
  finish(whole: boolean): Map<string, GraphBoxInfo> {
    const boxes = new Map<string, GraphBoxInfo>();
    const totals = (id: string) => ({
      taskIds: this.tasksIn.get(id) ?? [],
      total: this.tasksIn.get(id)?.length ?? 0,
      completed: this.closedIn.get(id) ?? 0,
    });
    for (const { id, title, href, project, alsoIn = [] } of this.containers.values()) {
      // A box holding only work from outside this view says nothing about its own progress.
      const own = this.tasksIn.has(id) || !this.drawn.has(id);
      const progress =
        whole && own && project !== null
          ? { total: project.taskCount, completed: project.completedTaskCount }
          : {};
      boxes.set(id, { id, title, href, project, alsoIn, ...totals(id), ...progress });
    }
    for (const group of this.groups.values()) {
      const inside = [...this.containers.values()].filter((item) => item.group?.id === group.id);
      const sum = (key: 'total' | 'completed') =>
        inside.reduce((count, item) => count + (boxes.get(item.id)?.[key] ?? 0), 0);
      boxes.set(group.id, {
        ...group,
        project: null,
        ...totals(group.id),
        total: sum('total'),
        completed: sum('completed'),
      });
    }
    return boxes;
  }
}

/** Order boxes by what their field means, such as urgent before low, and otherwise as they came. */
function inFieldOrder<Item extends { readonly id: string }>(
  items: readonly Item[],
  field: WorkGraphField | null,
): Item[] {
  const rank = field?.rank;
  if (field === null || rank === undefined) return [...items];
  const valueOf = (item: Item) => item.id.slice(field.key.length + 1);
  return [...items].sort((left, right) => rank(valueOf(left)) - rank(valueOf(right)));
}

/** The values an active filter asks for, which decide where a Project with several goes. */
function wantedValues(view: WorkGraphView): ReadonlySet<string> {
  const terms = view.filters.filter(
    (term) => term.field === view.groupBy?.key && (term.op === 'eq' || term.op === 'in'),
  );
  return new Set(
    terms.flatMap((term) =>
      Array.isArray(term.value) ? term.value.map(String) : [String(term.value)],
    ),
  );
}

/**
 * Give every Task a box. A subtask is drawn under its parent, so it goes where its topmost parent
 * goes, whatever its own fields say.
 */
function placeTasks(
  graph: WorkGraphOut,
  tasks: readonly WorkGraphTask[],
  builder: BoxBuilder,
  place: (row: WorkGraphRow) => Placement,
): ReadonlyMap<string, Placement> {
  const projects = new Map(graph.projects.map((project) => [project.id as string, project]));
  const byId = new Map(tasks.map((task) => [task.id as string, task]));
  const rootOf = (task: WorkGraphTask): WorkGraphTask => {
    const seen = new Set<string>();
    let root = task;
    while (root.parentTaskId !== null && !seen.has(root.id)) {
      seen.add(root.id);
      const parent = byId.get(root.parentTaskId);
      if (parent === undefined) break;
      root = parent;
    }
    return root;
  };
  return new Map(
    tasks.map((task) => {
      const root = rootOf(task);
      const project = root.projectId === null ? null : (projects.get(root.projectId) ?? null);
      const placement = place({ task: root, project });
      builder.draw(placement);
      return [task.id, placement];
    }),
  );
}

function orderedContainers(builder: BoxBuilder, field: WorkGraphField | null) {
  const containers = [...builder.containers.values()];
  if (field?.divides === 'task') {
    return inFieldOrder(containers, field).map(({ id, title }) => ({
      id,
      groupId: null,
      name: title,
    }));
  }
  const groupOrder = inFieldOrder([...builder.groups.values()], field).map((group) => group.id);
  return containers
    .map(({ id, title, group }) => ({ id, groupId: group?.id ?? null, name: title }))
    .sort(
      (left, right) =>
        groupOrder.indexOf(left.groupId ?? '') - groupOrder.indexOf(right.groupId ?? ''),
    );
}

/** Saved Project dependencies, when both Projects have a box of their own. */
function projectLinks(graph: WorkGraphOut, builder: BoxBuilder): GraphLink[] {
  return graph.dependencies
    .filter((edge) => edge.kind === 'project')
    .map((edge) => ({ from: projectBoxId(edge.blockingId), to: projectBoxId(edge.blockedId) }))
    .filter(({ from, to }) => builder.containers.has(from) && builder.containers.has(to));
}
