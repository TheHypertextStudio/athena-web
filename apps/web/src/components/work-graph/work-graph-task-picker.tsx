'use client';

/** Search for the Task to put on the other side of a dependency. */
import { PickerList, type PickerOption, StatusIcon } from '@docket/ui/components';
import { Plus } from '@docket/ui/icons';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@docket/ui/primitives';
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import { type JSX, useMemo, useState } from 'react';

/** Props for {@link WorkGraphTaskPicker}. */
export interface WorkGraphTaskPickerProps {
  /** The whole workspace, so that work outside the current view can be chosen. */
  readonly graph: WorkGraphOut;
  /** Tasks that cannot be chosen: the Task itself, and any choice that would make a loop. */
  readonly exclude: ReadonlySet<string>;
  /** What the button adds, such as "Add blocker". */
  readonly label: string;
  readonly onPick: (taskId: string) => void;
}

/** How many Tasks to list at once. Typing narrows the list. */
const LIMIT = 50;

/** The open Tasks that match what was typed. */
function choices(
  graph: WorkGraphOut,
  exclude: ReadonlySet<string>,
  query: string,
): readonly PickerOption[] {
  const words = query.toLowerCase().split(/\s+/u).filter(Boolean);
  const projects = new Map(graph.projects.map((project) => [project.id as string, project.name]));
  const options: PickerOption[] = [];
  for (const task of graph.tasks) {
    if (options.length === LIMIT) break;
    if (exclude.has(task.id) || task.category === 'completed' || task.category === 'canceled') {
      continue;
    }
    const project = task.projectId === null ? undefined : projects.get(task.projectId);
    const text = `${task.title} ${project ?? ''}`.toLowerCase();
    if (!words.every((word) => text.includes(word))) continue;
    options.push({
      value: task.id,
      label: task.title,
      icon: <StatusIcon type={task.category} label={task.statusName} />,
      supporting: project,
    });
  }
  return options;
}

/** A small button that opens a searchable list of the workspace's open Tasks. */
export function WorkGraphTaskPicker({
  graph,
  exclude,
  label,
  onPick,
}: WorkGraphTaskPickerProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const options = useMemo(
    () => (open ? choices(graph, exclude, query) : []),
    [exclude, graph, open, query],
  );
  const change = (next: boolean): void => {
    setOpen(next);
    setQuery('');
  };
  return (
    <Popover open={open} onOpenChange={change}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label={label} title={label}>
          <Plus aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent width="lg" align="end">
        <PickerList
          options={options}
          selected={null}
          onSelect={(taskId) => {
            onPick(taskId);
            change(false);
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
