/** Choose what to send to the graph an assistant shows. */
import { narrowWorkGraph, scopeWorkGraph, withoutClosedWork } from '@docket/work/work-graph';
import type { WorkGraphOut, WorkGraphScope } from '@docket/work/work-graph-contract';
import { nameMatch } from '@docket/work/name-match';
import type { ViewFilterTerm } from '@docket/work/view-fields';
import type { ZoomLevel } from '@docket/work-graph/camera';
import type { GraphSubject, WorkGraphCardData } from '@docket/work-graph/card-data';
import {
  defaultGroupKey,
  type WorkGraphField,
  type WorkGraphNames,
} from '@docket/work-graph/catalog';
import {
  buildWorkGraphModel,
  countWaiting,
  projectBoxId,
  type WorkGraphModel,
} from '@docket/work-graph/model';

import { webUrl } from '../mcp/entity-href';
import type { WorkGraphRequest } from './contract';

/**
 * The most Tasks to send. Hosts keep a card's data in the conversation, so a graph with more than
 * this is sent as Projects, and opening a Project asks for its Tasks.
 */
export const MOST_CARD_TASKS = 600;

const LEVELS: Readonly<Record<NonNullable<WorkGraphRequest['level']>, ZoomLevel>> = {
  initiatives: 'groups',
  projects: 'containers',
  tasks: 'tasks',
  details: 'details',
};

/** The scope a subject stands for. A Task's graph can cross any number of Projects, so it has none. */
export function scopeOf(subject: GraphSubject | null): WorkGraphScope | undefined {
  if (subject === null || subject.kind === 'task') return undefined;
  return { kind: subject.kind, id: subject.id } as WorkGraphScope;
}

/** What {@link selectWork} narrows by. */
export interface WorkSelection {
  readonly orgId: string;
  readonly graph: WorkGraphOut;
  readonly subject: GraphSubject | null;
  readonly catalog: readonly WorkGraphField[];
  readonly filters: readonly ViewFilterTerm[];
  readonly search: string;
}

/** Build the view that was asked for, with each Project as a box. */
export function selectWork(selection: WorkSelection): WorkGraphModel {
  const { orgId, graph, subject, catalog, filters, search } = selection;
  const scope = scopeOf(subject);
  return buildWorkGraphModel({
    orgId,
    graph: scopeWorkGraph(graph, scope),
    catalog,
    scope,
    view: {
      filters,
      search,
      groupBy: null,
      focusTaskId: subject?.kind === 'task' ? subject.id : null,
    },
  });
}

/** The same graph in Docket. */
export function graphHref(orgId: string, subject: GraphSubject | null, show: 'remaining' | 'all') {
  const params = new URLSearchParams();
  if (subject !== null) {
    params.set(subject.kind === 'task' ? 'rootTaskId' : `${subject.kind}Id`, subject.id);
  }
  if (show === 'all') params.set('closed', 'true');
  const query = params.toString();
  return webUrl(`/orgs/${orgId}/graph${query === '' ? '' : `?${query}`}`);
}

/** What {@link cardData} is made from. */
export interface CardInput extends WorkSelection {
  readonly workspace: string;
  readonly request: WorkGraphRequest;
  /** The view that was asked for, from {@link selectWork}. */
  readonly model: WorkGraphModel;
  readonly names: WorkGraphNames;
  readonly counts: WorkGraphCardData['counts'];
}

/** Build the card's data. */
export function cardData(input: CardInput): WorkGraphCardData {
  const { orgId, workspace, subject, request, filters, names, counts } = input;
  const { graph, holds } = workToSend(input);
  return {
    orgId,
    workspace,
    about: subject,
    show: request.show,
    groupBy: groupingOf(input, graph),
    filters,
    search: request.search,
    selectedId: selectedItem(
      graph,
      request.focus ?? (subject?.kind === 'task' ? subject.id : undefined),
    ),
    level: request.level === undefined ? null : LEVELS[request.level],
    holds,
    counts,
    graph,
    names: namesIn(graph, filters, names),
    waiting: waitingIn(graph, input.graph),
    href: graphHref(orgId, subject, request.show),
  };
}

/** Replace Tasks with the dependencies they make between their Projects. */
function projectsOf(graph: WorkGraphOut): WorkGraphOut {
  const projectOf = new Map(graph.tasks.map((task) => [task.id, task.projectId]));
  const edges = new Map<string, WorkGraphOut['dependencies'][number]>();
  for (const edge of graph.dependencies) {
    const ends =
      edge.kind === 'project'
        ? edge
        : {
            kind: 'project' as const,
            blockingId: projectOf.get(edge.blockingId),
            blockedId: projectOf.get(edge.blockedId),
          };
    const { blockingId, blockedId } = ends;
    if (blockingId == null || blockedId == null || blockingId === blockedId) continue;
    edges.set(`${blockingId}>${blockedId}`, { kind: 'project', blockingId, blockedId });
  }
  const projectIds = new Set<string>(graph.projects.map((project) => project.id));
  const projects = narrowWorkGraph(graph, { tasks: [], projectIds });
  return { ...projects, dependencies: [...edges.values()] };
}

/** The drawn part of a model, as data again. */
function drawnWork(graph: WorkGraphOut, model: WorkGraphModel): WorkGraphOut {
  const projectIds = [...model.boxes.values()].flatMap((box) => box.project?.id ?? []);
  return narrowWorkGraph(graph, {
    // Outside is worked out from the view again on the card, so a Task is only marked by its scope.
    tasks: [...model.tasks.values()],
    projectIds: new Set(projectIds),
  });
}

/** Find the item to open on, by id or by name. */
function selectedItem(graph: WorkGraphOut, focus: string | undefined): string | null {
  if (focus === undefined) return null;
  const items = [
    ...graph.projects.map(({ id, name }) => ({ key: projectBoxId(id), id, title: name })),
    ...graph.tasks.map(({ id, title }) => ({ key: id, id, title })),
  ];
  const exact = items.find((item) => item.id === focus);
  if (exact !== undefined) return exact.key;
  const [best] = items
    .map((item) => ({ key: item.key, score: nameMatch(focus, item.title) }))
    .sort((left, right) => right.score - left.score);
  return best === undefined || best.score === 0 ? null : best.key;
}

/** Only the people, teams and labels that this graph refers to, or that a filter names. */
function namesIn(
  graph: WorkGraphOut,
  filters: readonly ViewFilterTerm[],
  names: WorkGraphNames,
): WorkGraphNames {
  const used = new Set<unknown>([
    ...graph.tasks.flatMap((task) => [task.assigneeId, task.teamId, ...task.labelIds]),
    ...graph.projects.flatMap((project) => [project.leadId, project.teamId]),
    ...filters.flatMap((term) => (Array.isArray(term.value) ? (term.value as unknown[]) : [])),
  ]);
  return {
    people: names.people.filter((person) => used.has(person.id)),
    teams: names.teams.filter((team) => used.has(team.id)),
    labels: names.labels.filter((label) => used.has(label.id)),
  };
}

/** How many open Tasks wait for each Task that is sent, counted over the whole workspace. */
function waitingIn(sent: WorkGraphOut, all: WorkGraphOut): WorkGraphCardData['waiting'] {
  const waiting = countWaiting(all);
  return Object.fromEntries(
    sent.tasks.flatMap(({ id }) => {
      const count = waiting.get(id);
      return count === undefined ? [] : [[id, count]];
    }),
  );
}

/** Send as much as fits: everything in scope, or what the filters leave, or only the Projects. */
function workToSend(input: CardInput): Pick<WorkGraphCardData, 'graph' | 'holds'> {
  const { show } = input.request;
  const drawn = (model: WorkGraphModel) => {
    const work = drawnWork(input.graph, model);
    return show === 'all' ? work : withoutClosedWork(work);
  };
  const all = drawn(selectWork({ ...input, filters: [], search: '' }));
  if (all.tasks.length <= MOST_CARD_TASKS) return { graph: all, holds: 'all' };
  const filtered = drawn(input.model);
  return filtered.tasks.length <= MOST_CARD_TASKS
    ? { graph: filtered, holds: 'filtered' }
    : { graph: projectsOf(filtered), holds: 'projects' };
}

function groupingOf({ request, subject }: CardInput, graph: WorkGraphOut): string | null {
  if (request.groupBy === 'none') return null;
  if (request.groupBy !== undefined) return request.groupBy;
  // A Task's connections are few and cross Projects, so nothing more goes around them.
  return subject?.kind === 'task' ? null : defaultGroupKey(graph, subject?.kind);
}
