/**
 * What is set on a Task, in the few words and one order that every graph uses.
 *
 * @remarks
 * A fact is shown whole or left out. What is not set has no fact, so nothing ever says "None".
 */
import type { WorkGraphOut, WorkGraphTask } from '@docket/work/work-graph-contract';
import { isClosedWork } from '@docket/work/work-graph';
import { PRIORITY_LABEL } from '@docket/work/work-labels';

import type { WorkGraphLabel, WorkGraphNames } from './catalog';
import { titleWidth } from './text';

/** What a fact is about, which decides the mark in front of it. A status has none. */
export type FactKind =
  'status' | 'due' | 'priority' | 'person' | 'blocks' | 'milestone' | 'estimate' | 'label';

/** One thing known about a Task. */
export interface TaskFact {
  /** Tells a Task's facts apart. A Task can have several labels. */
  readonly key: string;
  readonly kind: FactKind;
  readonly text: string;
  /** What a screen reader says, which does not have the mark to go by. */
  readonly spoken: string;
  /** Set when an open Task is past its due date. */
  readonly late?: boolean;
  /** A label's stored colour. */
  readonly color?: string;
}

/** Everything the facts of a Task are written from, besides the Task. */
export interface FactBook {
  readonly personName: (actorId: string) => string | null;
  readonly labelOf: (labelId: string) => WorkGraphLabel | null;
  readonly milestoneName: (milestoneId: string) => string | null;
  /** How many open Tasks wait for a Task. */
  readonly waitingFor: (taskId: string) => number;
  /** Write a calendar date the way the person's language does. */
  readonly date: (isoDate: string) => string;
  /** Today where the person is, such as `2027-01-08`. */
  readonly today: string;
}

/** What {@link factBook} is made from. */
export interface FactSources {
  readonly graph: WorkGraphOut;
  readonly names: WorkGraphNames;
  /** From `countWaiting` in `./model`, over all the work there is and not only what is drawn. */
  readonly waiting: ReadonlyMap<string, number>;
  /** The language to write dates in, when it is not the browser's. */
  readonly locale?: string | undefined;
}

/** A moment's calendar date where the person is. */
export function localDate(at: Date): string {
  return `${String(at.getFullYear())}-${pad(at.getMonth() + 1)}-${pad(at.getDate())}`;
}

const pad = (part: number) => String(part).padStart(2, '0');

/** The start of a calendar date where the person is. */
function midnight(isoDate: string): Date {
  const [year = 0, month = 1, day = 1] = isoDate.split('-').map(Number);
  return new Date(year, month - 1, day);
}

/** Half a year. A date closer than this cannot be mistaken for the same day of another year. */
const NEAR_MS = 183 * 24 * 60 * 60 * 1000;

/** Put the names a graph refers to by id where the facts can find them. */
export function factBook({ graph, names, waiting, locale }: FactSources): FactBook {
  const today = localDate(new Date());
  const people = new Map(names.people.map((person) => [person.id, person.name]));
  const labels = new Map(names.labels.map((label) => [label.id, label]));
  const milestones = new Map<string, string>(graph.milestones.map(({ id, name }) => [id, name]));
  return {
    personName: (id) => people.get(id) ?? null,
    labelOf: (id) => labels.get(id) ?? null,
    milestoneName: (id) => milestones.get(id) ?? null,
    waitingFor: (id) => waiting.get(id) ?? 0,
    date: (isoDate) => writeDate(isoDate, today, locale),
    today,
  };
}

/**
 * List what is set on a Task, most useful first and its status before all.
 *
 * @param outside - Whether the Task is only here because it blocks work in this view, where nothing
 * else shows that.
 */
export function taskFacts(
  task: WorkGraphTask,
  book: FactBook,
  outside = false,
): readonly TaskFact[] {
  const waiting = book.waitingFor(task.id);
  const priority = task.priority === 'none' ? null : PRIORITY_LABEL[task.priority];
  const { estimate } = task;
  return [
    plain('status', outside ? `${task.statusName}, outside this view` : task.statusName),
    dueFact(task, book),
    plain('priority', priority, priority === null ? null : `${priority} priority`),
    plain('person', task.assigneeId === null ? null : book.personName(task.assigneeId)),
    plain('blocks', waiting === 0 ? null : `Blocks ${count(waiting, 'task')}`),
    plain('milestone', task.milestoneId === null ? null : book.milestoneName(task.milestoneId)),
    plain('estimate', estimate === null || estimate <= 0 ? null : count(estimate, 'point')),
    ...task.labelIds.map((id): TaskFact | null => {
      const label = book.labelOf(id);
      if (label === null) return null;
      const { name, color } = label;
      return { key: `label:${id}`, kind: 'label', text: name, spoken: name, color };
    }),
  ].filter((fact) => fact !== null);
}

/** Write a date in as few words as possible, with its year only when it is far away. */
function writeDate(isoDate: string, today: string, locale: string | undefined): string {
  const at = midnight(isoDate);
  const far = Math.abs(at.getTime() - midnight(today).getTime()) > NEAR_MS;
  const year = far ? { year: 'numeric' as const } : {};
  return at.toLocaleDateString(locale, { month: 'short', day: 'numeric', ...year });
}

function nextDay(isoDate: string): string {
  const day = midnight(isoDate);
  day.setDate(day.getDate() + 1);
  return localDate(day);
}

/** When a Task is due. Finished work is never late. */
function dueFact(task: WorkGraphTask, book: FactBook): TaskFact | null {
  if (task.dueDate === null) return null;
  const due = task.dueDate.slice(0, 10);
  const say = (text: string, late = false): TaskFact => ({
    key: 'due',
    kind: 'due',
    text,
    spoken: text,
    late,
  });
  if (isClosedWork(task) || due > nextDay(book.today)) return say(`Due ${book.date(due)}`);
  if (due < book.today) return say(`Overdue since ${book.date(due)}`, true);
  return say(due === book.today ? 'Due today' : 'Due tomorrow');
}

const count = (amount: number, noun: string) =>
  `${String(amount)} ${noun}${amount === 1 ? '' : 's'}`;

/** A fact with nothing to say but its words, or null when there are none. */
function plain(kind: FactKind, text: string | null, spoken = text): TaskFact | null {
  return text === null ? null : { key: kind, kind, text, spoken: spoken ?? text };
}

/** The space between two facts, and what a fact's mark takes. The page's styles use the same. */
const FACT_GAP = 12;
const FACT_MARK = 22;

/**
 * Divide facts into lines. Facts after the last line are left out whole.
 *
 * @param facts - The facts, most useful first.
 * @param width - The width of a line.
 * @param most - The most lines to fill.
 */
export function factRows(
  facts: readonly TaskFact[],
  width: number,
  most: number,
): readonly (readonly TaskFact[])[] {
  const rows: TaskFact[][] = [];
  let used = 0;
  for (const fact of facts) {
    const needs = titleWidth(fact.text) + (fact.kind === 'status' ? 0 : FACT_MARK);
    const row = rows.at(-1);
    if (row !== undefined && used + FACT_GAP + needs <= width) {
      row.push(fact);
      used += FACT_GAP + needs;
    } else if (rows.length < most) {
      rows.push([fact]);
      used = needs;
    } else break;
  }
  return rows;
}
