'use client';

/** Which of a Project's Initiatives the graph shows it under, and the way to change that. */
import { PickerList } from '@docket/ui/components';
import { Edit, Target } from '@docket/ui/icons';
import { Button, Popover, PopoverContent, PopoverTrigger } from '@docket/ui/primitives';
import type { WorkGraphOut, WorkGraphProject } from '@docket/work/work-graph-contract';
import { type JSX, useState } from 'react';

import type { DependencyWrites } from './use-work-graph';

/** Props for {@link MainInitiativePicker}. */
export interface MainInitiativePickerProps {
  readonly graph: WorkGraphOut;
  readonly project: WorkGraphProject;
  readonly writes: DependencyWrites;
}

/** The Initiatives a Project contributes to, by name, the one it is shown in first. */
export function initiativesOf(graph: WorkGraphOut, project: WorkGraphProject) {
  return project.initiativeIds.flatMap(
    (id) => graph.initiatives.find((initiative) => initiative.id === id) ?? [],
  );
}

/** A small button that opens a searchable list of the Project's own Initiatives. */
export function MainInitiativePicker({
  graph,
  project,
  writes,
}: MainInitiativePickerProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const initiatives = initiativesOf(graph, project);
  const label = 'Change which initiative shows this project';
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" iconOnly aria-label={label} title={label}>
          <Edit aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent width="lg" align="end">
        <PickerList
          options={initiatives.map((initiative) => ({
            value: initiative.id,
            label: initiative.name,
            icon: <Target aria-hidden="true" className="size-4" />,
          }))}
          selected={initiatives[0]?.id ?? null}
          onSelect={(initiativeId) => {
            setOpen(false);
            writes.chooseInitiative({ projectId: project.id, initiativeId });
          }}
          searchPlaceholder="Search initiatives"
          emptyText="No matching initiatives"
          ariaLabel={label}
        />
      </PopoverContent>
    </Popover>
  );
}
