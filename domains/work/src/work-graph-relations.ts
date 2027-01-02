/** What holds what in a work graph, and which boxes its dependencies join. */
import { type GraphLink, LinkIndex, linkKey } from './work-graph-arrange';
import type { MapContainer, MapInput, MapTask } from './work-graph-map';

/**
 * What holds what, and which boxes the dependencies join.
 *
 * @remarks
 * Every arrangement of a graph needs these facts, and so does a list of it on a phone.
 */
export class GraphRelations {
  /** Subtasks by the Task they are part of. */
  readonly children: ReadonlyMap<string, readonly MapTask[]>;
  /** Tasks that are nobody's subtask here, by container. */
  readonly roots: ReadonlyMap<string, readonly MapTask[]>;
  readonly containersByGroup: ReadonlyMap<string, readonly MapContainer[]>;
  readonly groupOf: ReadonlyMap<string, string>;
  readonly containerLinks: readonly Readonly<CountedLink>[];
  readonly groupLinks: readonly Readonly<CountedLink>[];
  readonly rootLinks: readonly GraphLink[];
  /** The lines above, to look up by the boxes they join. */
  readonly between: Readonly<Record<'groups' | 'containers' | 'tasks', LinkIndex>>;

  /** @param input - The boxes, Tasks and dependencies. */
  constructor(input: Omit<MapInput, 'view'>) {
    const byId = new Map(input.tasks.map((task) => [task.id, task]));
    const rootOf = (id: string): string => {
      const seen = new Set([id]);
      let current = byId.get(id);
      while (current?.parentId && byId.has(current.parentId) && !seen.has(current.parentId)) {
        seen.add(current.parentId);
        current = byId.get(current.parentId);
      }
      return current?.id ?? id;
    };
    const rootIds = new Map(input.tasks.map((task) => [task.id, rootOf(task.id)]));
    this.children = groupBy(input.tasks, (task) =>
      rootIds.get(task.id) === task.id ? null : task.parentId,
    );
    this.roots = groupBy(input.tasks, (task) =>
      rootIds.get(task.id) === task.id ? task.containerId : null,
    );
    this.containersByGroup = groupBy(input.containers, (container) => container.groupId);
    this.groupOf = new Map(
      input.containers.flatMap((container) =>
        container.groupId === null ? [] : [[container.id, container.groupId] as const],
      ),
    );
    // A subtask is drawn with its parent, so it belongs to whatever container the parent is in.
    const containerOf = new Map(
      input.tasks.map((task) => [
        task.id,
        byId.get(rootIds.get(task.id) ?? task.id)?.containerId ?? task.containerId,
      ]),
    );
    this.rootLinks = rollUp(input.taskLinks, (id) => rootIds.get(id));
    const crossing = [
      ...input.taskLinks.flatMap(({ from, to }) => {
        const start = containerOf.get(from);
        const end = containerOf.get(to);
        return start === undefined || end === undefined ? [] : [{ from: start, to: end }];
      }),
      ...input.containerLinks,
    ];
    this.containerLinks = rollUp(crossing, (id) => id);
    this.groupLinks = rollUp(crossing, (id) => this.groupOf.get(id) ?? id);
    this.between = {
      groups: new LinkIndex(this.groupLinks),
      containers: new LinkIndex(this.containerLinks),
      tasks: new LinkIndex(this.rootLinks),
    };
  }
}

/** One line standing for several. */
interface CountedLink extends GraphLink {
  count: number;
}

/** Count how many links join each pair once their ends are replaced by what holds them. */
function rollUp(links: readonly GraphLink[], holder: (id: string) => string | undefined) {
  const pairs = new Map<string, CountedLink>();
  for (const link of links) {
    const from = holder(link.from);
    const to = holder(link.to);
    if (from === undefined || to === undefined || from === to) continue;
    const key = linkKey(from, to);
    const pair = pairs.get(key);
    if (pair) pair.count += 1;
    else pairs.set(key, { from, to, count: 1 });
  }
  return [...pairs.values()];
}

function groupBy<Item>(items: readonly Item[], keyOf: (item: Item) => string | null) {
  const groups = new Map<string, Item[]>();
  for (const item of items) {
    const key = keyOf(item);
    if (key === null) continue;
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}
