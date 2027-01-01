'use client';

/** The facts of a Task on the graph. Which ones, and in what order, comes from `@docket/work-graph/facts`. */
import { ActorAvatar, labelColorKey, RowMeta } from '@docket/ui/components';
import { ArrowRight, Calendar, Flag, Timer } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { TaskFact } from '@docket/work-graph/facts';
import type { JSX } from 'react';

import { PriorityGlyph } from '@/components/task-detail/PriorityGlyph';

/** Props for {@link FactMark}. */
interface FactMarkProps {
  readonly fact: TaskFact;
  readonly task: WorkGraphTask;
}

const ICON = 'size-4 shrink-0';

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

/** Props for {@link WorkGraphFacts}. */
export interface WorkGraphFactsProps {
  readonly task: WorkGraphTask;
  readonly facts: readonly TaskFact[];
  /** Go on to as many lines as it takes, in place of one line that is known to fit. */
  readonly wrap?: boolean;
}

/** Draw facts beside each other, each with a mark that says what it is about. */
export function WorkGraphFacts({ task, facts, wrap = false }: WorkGraphFactsProps): JSX.Element {
  return (
    <span
      className={cn(
        'text-on-surface-variant text-body-medium flex items-center gap-x-3',
        wrap ? 'flex-wrap gap-y-1' : 'overflow-hidden',
      )}
    >
      {facts.map((fact) => (
        <RowMeta
          key={fact.key}
          tone={fact.late === true ? 'error' : 'default'}
          className="max-w-full shrink-0 whitespace-nowrap"
        >
          <span aria-hidden="true" className="contents">
            <FactMark fact={fact} task={task} />
          </span>
          <span className="truncate">{fact.text}</span>
        </RowMeta>
      ))}
    </span>
  );
}
