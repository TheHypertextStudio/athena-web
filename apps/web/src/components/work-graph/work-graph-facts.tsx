'use client';

/** The facts of a Task on the graph. Which ones, and in what order, comes from `@docket/work-graph/facts`. */
import { ActorAvatar, labelColorKey, RowMeta, StatusIcon } from '@docket/ui/components';
import { ArrowRight, Calendar, Flag, Timer } from '@docket/ui/icons';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { TaskFact } from '@docket/work-graph/facts';
import type { JSX, ReactNode } from 'react';

import { PriorityGlyph } from '@/components/task-detail/PriorityGlyph';
import { PropertyRow } from '@/components/task-detail/PropertyRow';

import { ScrollFade } from './work-graph-fade';

/** Props for {@link FactMark}. */
interface FactMarkProps {
  readonly fact: TaskFact;
  readonly task: WorkGraphTask;
}

const ICON = 'size-4 shrink-0';

/** Props for {@link WorkGraphFacts}. */
export interface WorkGraphFactsProps {
  readonly task: WorkGraphTask;
  readonly facts: readonly TaskFact[];
}

/** Draw facts on one line that is known to fit, each with a mark that says what it is about. */
export function WorkGraphFacts({ task, facts }: WorkGraphFactsProps): JSX.Element {
  return (
    <span className="text-on-surface-variant text-body-medium flex items-center gap-x-3 overflow-hidden">
      {facts.map((fact) => (
        <Fact key={fact.key} fact={fact} mark={<FactMark fact={fact} task={task} />} />
      ))}
    </span>
  );
}

/** Props for {@link WorkGraphProperties}. */
export interface WorkGraphPropertiesProps {
  readonly task: WorkGraphTask;
  readonly facts: readonly TaskFact[];
  /** One line that scrolls sideways, in place of a labelled row for each fact. */
  readonly oneLine: boolean;
  /** What sort of Task it is, when it is more than a plain one. */
  readonly type: ReactNode;
}

function FactMark({ fact, task }: FactMarkProps): JSX.Element | null {
  switch (fact.kind) {
    case 'due':
      return <Calendar className={ICON} />;
    case 'priority':
      return <PriorityGlyph priority={task.priority} className="shrink-0" />;
    case 'person':
      return <ActorAvatar kind="human" name={fact.text} size={16} />;
    case 'blocks':
      return <ArrowRight className={ICON} />;
    case 'milestone':
      return <Flag className={ICON} />;
    case 'estimate':
      return <Timer className={ICON} />;
    case 'label':
      return (
        <span
          data-label-color={labelColorKey(fact.color)}
          className="mx-1 size-2 shrink-0 rounded-full bg-(--label-dot)"
        />
      );
    case 'status':
      return null;
  }
}

/** Props for {@link Fact}. */
interface FactProps {
  readonly fact: Pick<TaskFact, 'text' | 'late'>;
  readonly mark: ReactNode;
}

function Fact({ fact, mark }: FactProps): JSX.Element {
  return (
    <RowMeta
      tone={fact.late === true ? 'error' : 'default'}
      className="max-w-full shrink-0 whitespace-nowrap"
    >
      <span aria-hidden="true" className="contents">
        {mark}
      </span>
      <span className="truncate">{fact.text}</span>
    </RowMeta>
  );
}

/** The rows a Task always has, and the ones it has when they are set. */
const ROWS = [
  { kind: 'status', label: 'Status', always: true },
  { kind: 'priority', label: 'Priority', always: true },
  { kind: 'person', label: 'Assignee', always: true },
  { kind: 'milestone', label: 'Milestone', always: false },
  { kind: 'label', label: 'Labels', always: false },
  { kind: 'due', label: 'Due', always: true },
  { kind: 'estimate', label: 'Estimate', always: false },
] as const;

/**
 * Everything the graph knows about the selected Task, until its controls are ready.
 *
 * @remarks
 * How many Tasks it blocks is left out, because the list of them is right below.
 */
export function WorkGraphProperties({
  task,
  facts,
  oneLine,
  type,
}: WorkGraphPropertiesProps): JSX.Element {
  const draw = (fact: TaskFact): JSX.Element => (
    <Fact
      key={fact.key}
      fact={fact}
      mark={
        fact.kind === 'status' ? (
          <StatusIcon type={task.category} label={task.statusName} className={ICON} />
        ) : (
          <FactMark fact={fact} task={task} />
        )
      }
    />
  );
  if (!oneLine) {
    return (
      <div className="text-body-medium flex flex-col">
        {ROWS.map(({ kind, label, always }) => {
          const set = facts.filter((fact) => fact.kind === kind);
          return always || set.length > 0 ? (
            <PropertyRow key={kind} label={label}>
              <div className="flex min-w-0 gap-3 overflow-hidden px-2">{set.map(draw)}</div>
            </PropertyRow>
          ) : null;
        })}
      </div>
    );
  }
  // The line runs to the edges of the sheet, so what is cut off is plainly further along.
  return (
    <ScrollFade axis="x" className="-mx-4">
      <div className="text-on-surface-variant text-body-medium flex h-10 items-center gap-x-4 px-4">
        {facts.filter(({ kind }) => kind !== 'blocks').map(draw)}
        {type}
      </div>
    </ScrollFade>
  );
}
