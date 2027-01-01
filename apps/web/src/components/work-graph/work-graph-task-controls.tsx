'use client';

/**
 * The selected Task's properties as the controls of the task page, so that each one can be changed
 * where it is read.
 */
import type { TaskDetail } from '@docket/work/task-model';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { TaskFact } from '@docket/work-graph/facts';
import { cn } from '@docket/ui/lib/utils';
import type { JSX, ReactNode } from 'react';

import { PropertyRow } from '@/components/task-detail/PropertyRow';
import {
  AssigneeField,
  DueField,
  MENU_CHIP_CLASS,
  PriorityField,
  ProjectField,
  StatusField,
  type TaskPropertyModel,
} from '@/components/task-detail/task-masthead-properties';
import { ROW_CONTROL_CLASS } from '@/components/task-detail/task-properties-panel';
import {
  CycleField,
  EstimateField,
  hasEstimate,
  LabelsField,
  MilestoneField,
  ProgramField,
} from '@/components/task-detail/task-secondary-properties';
import { useTaskPropertyModel } from '@/components/task-detail/use-task-property-model';
import { useTaskRosters } from '@/components/task-detail/use-task-rosters';
import { ENTITY_METADATA_CHIP_CLASS } from '@/components/views/entity-detail-layout';
import { type TaskDetailData, useTaskDetail } from '@/lib/use-task-detail';
import { useTaskMutations } from '@/lib/use-task-mutations';

import { WorkGraphProperties } from './work-graph-facts';
import { ScrollFade } from './work-graph-fade';

/** A chip keeps its whole value in view, because the line scrolls. */
const CHIP_SIZE = 'text-body-medium h-10 w-auto max-w-64 shrink-0';

/** Props for {@link WorkGraphTaskControls}. */
export interface WorkGraphTaskControlsProps {
  readonly orgId: string;
  /** The Task as the graph knows it, which is shown until the whole Task has been read. */
  readonly task: WorkGraphTask;
  readonly facts: readonly TaskFact[];
  /** One line of chips that scrolls sideways, in place of a labelled row for each property. */
  readonly oneLine: boolean;
  /** What sort of Task it is, when it is more than a plain one. */
  readonly type: ReactNode;
}

/** The Task's properties, editable once the Task has been read. */
export function WorkGraphTaskControls({
  orgId,
  task,
  facts,
  oneLine,
  type,
}: WorkGraphTaskControlsProps): JSX.Element {
  const detail = useTaskDetail(orgId, task.id);
  if (detail.task === null) {
    return <WorkGraphProperties task={task} facts={facts} oneLine={oneLine} type={type} />;
  }
  return (
    <Controls orgId={orgId} task={detail.task} detail={detail} oneLine={oneLine} type={type} />
  );
}

/** Props for {@link Controls}. */
interface ControlsProps extends Pick<WorkGraphTaskControlsProps, 'orgId' | 'oneLine' | 'type'> {
  readonly task: TaskDetail;
  readonly detail: TaskDetailData;
}

function Controls({ orgId, task, detail, oneLine, type }: ControlsProps): JSX.Element {
  const mutations = useTaskMutations(orgId, task.id, detail.detailKey, detail.activityKey);
  const rosters = useTaskRosters(orgId, task);
  const { model } = useTaskPropertyModel({
    orgId,
    task,
    canEdit: detail.capabilities?.contribute ?? false,
    workflowStates: detail.workflowStates,
    rosters,
    mutations,
  });
  return oneLine ? (
    <PropertyChips model={model} type={type} />
  ) : (
    <PropertyRows model={model} type={type} />
  );
}

/** Props for {@link PropertyRows} and {@link PropertyChips}. */
interface PropertiesProps extends Pick<WorkGraphTaskControlsProps, 'type'> {
  readonly model: TaskPropertyModel;
}

/** One labelled row for each property, like the list beside a task on its own page. */
function PropertyRows({ model, type }: PropertiesProps): JSX.Element {
  const { task, secondary } = model;
  const field = { model, triggerClassName: ROW_CONTROL_CLASS };
  return (
    <div role="group" aria-label="Task properties" className="text-body-medium flex flex-col">
      <PropertyRow label="Status">
        <StatusField {...field} />
      </PropertyRow>
      <PropertyRow label="Priority">
        <PriorityField {...field} />
      </PropertyRow>
      <PropertyRow label="Assignee">
        <AssigneeField {...field} />
      </PropertyRow>
      <PropertyRow label={model.projectLabel}>
        <ProjectField {...field} />
      </PropertyRow>
      {task.milestoneId ? (
        <PropertyRow label="Milestone">
          <MilestoneField {...field} />
        </PropertyRow>
      ) : null}
      {task.cycleId ? (
        <PropertyRow label={secondary.cycleLabel}>
          <CycleField {...field} />
        </PropertyRow>
      ) : null}
      {task.programId ? (
        <PropertyRow label={secondary.programLabel}>
          <ProgramField {...field} />
        </PropertyRow>
      ) : null}
      {task.labels.length > 0 ? (
        <PropertyRow label="Labels">
          <LabelsField {...field} />
        </PropertyRow>
      ) : null}
      <PropertyRow label="Due">
        <DueField {...field} />
      </PropertyRow>
      {task.estimate != null && hasEstimate(secondary.estimationScale) ? (
        <PropertyRow label="Estimate">
          <EstimateField {...field} />
        </PropertyRow>
      ) : null}
      {type === null ? null : (
        <PropertyRow label="Type">
          <div className="px-2">{type}</div>
        </PropertyRow>
      )}
    </div>
  );
}

/** One line of chips that scrolls sideways, like the ones on a task's own page on a phone. */
function PropertyChips({ model, type }: PropertiesProps): JSX.Element {
  const { task, secondary } = model;
  const menuChip = { model, triggerClassName: cn(MENU_CHIP_CLASS, CHIP_SIZE) };
  const chip = { model, triggerClassName: cn(ENTITY_METADATA_CHIP_CLASS, CHIP_SIZE) };
  return (
    <ScrollFade axis="x" className="-mx-4">
      <div
        role="group"
        aria-label="Task properties"
        className="text-body-medium flex items-center gap-2 px-4"
      >
        <StatusField {...menuChip} />
        <PriorityField {...menuChip} />
        <AssigneeField {...chip} />
        <ProjectField {...chip} />
        <DueField {...chip} />
        {task.milestoneId ? <MilestoneField {...chip} /> : null}
        {task.programId ? <ProgramField {...chip} /> : null}
        {task.cycleId ? <CycleField {...chip} /> : null}
        {task.estimate != null && hasEstimate(secondary.estimationScale) ? (
          <EstimateField {...chip} />
        ) : null}
        {task.labels.length > 0 ? <LabelsField {...chip} /> : null}
        {type}
      </div>
    </ScrollFade>
  );
}
