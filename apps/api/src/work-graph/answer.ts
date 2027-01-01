/** The short answer an assistant reads about a work graph. */
import { dependencyOrder } from '@docket/work/work-graph-arrange';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { GraphSubject } from '@docket/work-graph/card-data';
import type { NamedItem } from '@docket/work-graph/catalog';
import {
  type GraphBoxInfo,
  linkedChain,
  openBlockers,
  type WorkGraphModel,
} from '@docket/work-graph/model';

import { entityHref } from '../mcp/entity-href';
import { ANSWER_LIMIT, type WorkGraphAnswer } from './contract';

/** What an answer is written from. */
export interface AnswerInput {
  readonly orgId: string;
  readonly workspace: string;
  readonly subject: GraphSubject | null;
  readonly others: readonly GraphSubject[];
  readonly show: WorkGraphAnswer['show'];
  /** What was asked for, always with the completed work so that it can be counted. */
  readonly everything: WorkGraphModel;
  readonly people: readonly NamedItem[];
  readonly href: string;
}

/** The Tasks asked for. Blockers from elsewhere are drawn but never counted. */
const asked = (model: WorkGraphModel): readonly WorkGraphTask[] =>
  [...model.tasks.values()].filter((task) => !model.outside.has(task.id));

const isOpen = (task: WorkGraphTask) =>
  task.category !== 'completed' && task.category !== 'canceled';

function countTasks(tasks: readonly WorkGraphTask[]): WorkGraphAnswer['counts'] {
  const open = tasks.filter(isOpen);
  const count = (matches: (task: WorkGraphTask) => boolean) => open.filter(matches).length;
  return {
    remaining: open.length,
    inProgress: count((task) => task.category === 'started'),
    ready: count((task) => !task.blocked && task.category !== 'started'),
    blocked: count((task) => task.blocked),
    completed: tasks.filter((task) => task.category === 'completed').length,
  };
}

/** Tasks that can be worked on now, starting with the ones that hold back the most. */
function nextTasks({ orgId, everything: model, people }: AnswerInput): WorkGraphAnswer['next'] {
  const names = new Map(people.map((person) => [person.id, person.name]));
  const held = (task: WorkGraphTask) =>
    [...linkedChain(task.id, model.links.after)].filter((id) => {
      const other = model.tasks.get(id);
      return other !== undefined && isOpen(other);
    }).length;
  return asked(model)
    .filter((task) => isOpen(task) && !task.blocked)
    .map((task) => ({ task, blocks: held(task) }))
    .sort(
      (left, right) =>
        right.blocks - left.blocks ||
        (left.task.dueDate ?? '9999').localeCompare(right.task.dueDate ?? '9999'),
    )
    .slice(0, ANSWER_LIMIT)
    .map(({ task, blocks }) => ({
      id: task.id,
      title: task.title,
      status: task.statusName,
      project: projectName(model, task),
      assignee: task.assigneeId === null ? null : (names.get(task.assigneeId) ?? null),
      dueDate: task.dueDate?.slice(0, 10) ?? null,
      blocks,
      href: entityHref(orgId, 'task', task.id),
    }));
}

function projectName(model: WorkGraphModel, task: WorkGraphTask): string | null {
  if (task.projectId === null) return null;
  for (const box of model.boxes.values()) if (box.project?.id === task.projectId) return box.title;
  return null;
}

function blockedTasks(model: WorkGraphModel): WorkGraphAnswer['blocked'] {
  return asked(model)
    .filter((task) => isOpen(task) && task.blocked)
    .slice(0, ANSWER_LIMIT)
    .map((task) => ({
      id: task.id,
      title: task.title,
      blockedBy: openBlockers(model, task.id).map((blocker) => blocker.title),
    }));
}

/** Which boxes hold open work that each box needs. */
function boxesNeeded(model: WorkGraphModel): ReadonlyMap<string, ReadonlySet<string>> {
  const boxOf = new Map(model.map.tasks.map((task) => [task.id, task.containerId]));
  const needed = new Map<string, Set<string>>();
  const add = (from: string | undefined, to: string | undefined): void => {
    if (from === undefined || to === undefined || from === to) return;
    needed.set(to, (needed.get(to) ?? new Set()).add(from));
  };
  for (const link of model.map.containerLinks) {
    if (model.boxes.get(link.from)?.project?.category !== 'completed') add(link.from, link.to);
  }
  for (const task of model.tasks.values()) {
    if (!isOpen(task)) continue;
    for (const blocker of openBlockers(model, task.id))
      add(boxOf.get(blocker.id), boxOf.get(task.id));
  }
  return needed;
}

/** The Projects in the order they can be worked through. */
function projectRows(model: WorkGraphModel): WorkGraphAnswer['projects'] {
  const boxes = [...model.boxes.values()].filter(
    (box) =>
      box.project !== null &&
      (box.taskIds.length > 0 || !model.map.tasks.some((task) => task.containerId === box.id)),
  );
  const needed = boxesNeeded(model);
  const byId = new Map(boxes.map((box) => [box.id, box]));
  const links = [...needed].flatMap(([to, from]) => [...from].map((id) => ({ from: id, to })));
  const title = (id: string) => model.boxes.get(id)?.title ?? '';
  return dependencyOrder([...byId.keys()], links)
    .flatMap((id): GraphBoxInfo[] => {
      const box = byId.get(id);
      return box === undefined ? [] : [box];
    })
    .map((box) => ({
      id: box.project?.id ?? box.id,
      title: box.title,
      remaining: box.total - box.completed,
      completed: box.completed,
      blockedBy: [...(needed.get(box.id) ?? [])].map(title),
    }));
}

/** Write the answer. */
export function answerFor(input: AnswerInput): WorkGraphAnswer {
  const { orgId, workspace, subject, everything, show, href } = input;
  const projects = projectRows(everything);
  return {
    orgId,
    workspace,
    about:
      subject === null ? null : { ...subject, href: entityHref(orgId, subject.kind, subject.id) },
    otherMatches: [...input.others],
    show,
    counts: countTasks(asked(everything)),
    next: nextTasks(input),
    blocked: blockedTasks(everything),
    projects: projects.slice(0, ANSWER_LIMIT * 2),
    projectCount: projects.length,
    href,
  };
}

/** Say the answer in words, for assistants that read only text. */
export function answerText(answer: WorkGraphAnswer): string {
  const { counts } = answer;
  const name = answer.about?.title ?? answer.workspace;
  const lines = [
    `${name}: ${String(counts.remaining)} tasks remaining and ${String(counts.completed)} completed. ${String(counts.inProgress)} in progress, ${String(counts.ready)} ready to start, ${String(counts.blocked)} blocked.`,
  ];
  if (answer.otherMatches.length > 0) {
    lines.push(
      `Also matches: ${answer.otherMatches.map((item) => `${item.title} (${item.kind})`).join(', ')}.`,
    );
  }
  lines.push('Only dependencies recorded in Docket are known.');
  return lines.join('\n');
}
