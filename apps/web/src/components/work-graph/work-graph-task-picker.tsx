'use client';

/** Choose the Tasks on the other side of a Task's dependencies, by searching. */
import { PickerList, type PickerOption, StatusIcon } from '@docket/ui/components';
import { Edit, Plus } from '@docket/ui/icons';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@docket/ui/primitives';
import { isClosedWork } from '@docket/work/work-graph';
import type { WorkGraphOut, WorkGraphTask } from '@docket/work/work-graph-contract';
import { type JSX, useMemo, useState } from 'react';

/** Props for {@link WorkGraphTaskPicker}. */
export interface WorkGraphTaskPickerProps {
  /** The whole workspace, so that work outside the current view can be chosen. */
  readonly graph: WorkGraphOut;
  /** The Tasks that are there now. They lead the list, and choosing one again takes it away. */
  readonly chosen: readonly WorkGraphTask[];
  /** Tasks that cannot be chosen: the Task itself, and any choice that would make a loop. */
  readonly exclude: ReadonlySet<string>;
  /** What the button does, such as "Change what blocks this". */
  readonly label: string;
  readonly onToggle: (taskId: string, chosen: boolean) => void;
}

/** How many Tasks to list at once. Typing narrows the list. */
const LIMIT = 50;

/** A small button that opens a searchable list of the workspace's open Tasks. */
export function WorkGraphTaskPicker({
  graph,
  chosen,
  exclude,
  label,
  onToggle,
}: WorkGraphTaskPickerProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  // The Tasks that led the list when it opened stay there, so that nothing moves under the pointer.
  const [led, setLed] = useState(chosen);
  const options = useMemo(
    () => (open ? choices({ graph, chosen: led, exclude, query }) : []),
    [exclude, graph, led, open, query],
  );
  const selected = chosen.map((task) => task.id as string);
  return (
    <Popover
      open={open}
      onOpenChange={(next) => {
        setLed(chosen);
        setQuery('');
        setOpen(next);
      }}
    >
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label={label} title={label}>
          {chosen.length === 0 ? <Plus aria-hidden="true" /> : <Edit aria-hidden="true" />}
        </Button>
      </PopoverTrigger>
      <PopoverContent width="lg" align="end">
        <PickerList
          multiple
          options={options}
          selected={selected}
          onSelect={(taskId) => {
            onToggle(taskId, !selected.includes(taskId));
          }}
          query={query}
          onQueryChange={setQuery}
          filter="none"
          searchPlaceholder="Search tasks"
          emptyText="No matching tasks"
          ariaLabel={label}
        />
      </PopoverContent>
    </Popover>
  );
}

/** What the list is made from. */
interface ChoicesInput extends Pick<WorkGraphTaskPickerProps, 'graph' | 'chosen' | 'exclude'> {
  readonly query: string;
}

/** The Tasks already chosen, then the open Tasks, that match what was typed. */
function choices({ graph, chosen, exclude, query }: ChoicesInput): readonly PickerOption[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const projects = new Map(graph.projects.map((project) => [project.id as string, project.name]));
  const first = new Set(chosen.map((task) => task.id as string));
  const options: PickerOption[] = [];
  const offer = (task: WorkGraphTask): void => {
    const project = task.projectId === null ? undefined : projects.get(task.projectId);
    const text = `${task.title} ${project ?? ''}`.toLowerCase();
    if (!words.every((word) => text.includes(word))) return;
    options.push({
      value: task.id,
      label: task.title,
      icon: <StatusIcon type={task.category} label={task.statusName} />,
      supporting: project,
    });
  };
  chosen.forEach(offer);
  for (const task of graph.tasks) {
    if (options.length >= LIMIT) break;
    if (!first.has(task.id) && !exclude.has(task.id) && !isClosedWork(task)) offer(task);
  }
  return options;
}
