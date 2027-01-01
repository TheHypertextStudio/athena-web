'use client';

/**
 * The selected Task's properties as the controls of the task page, so that each one can be changed
 * where it is read.
 */
import type { TaskDetail } from '@docket/work/task-model';
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { TaskFact } from '@docket/work-graph/facts';
import type { JSX, ReactNode } from 'react';

import {
  AssigneeField,
  DueField,
  PriorityField,
  ProjectField,
  StatusField,
} from '@/components/task-detail/task-masthead-properties';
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
import { type TaskDetailData, useTaskDetail } from '@/lib/use-task-detail';
import { useTaskMutations } from '@/lib/use-task-mutations';

import { WorkGraphProperties } from './work-graph-facts';
import { ScrollFade } from './work-graph-fade';

/** A filled tonal control, one step above the surfaces around it, so it reads as pressable. */
const CONTROL =
  'bg-surface-container-highest hover:bg-surface-container-highest/70 text-body-medium rounded-corner-md h-10 w-auto max-w-64 shrink-0 justify-start px-3';

/** Props for {@link WorkGraphTaskControls}. */
export interface WorkGraphTaskControlsProps {
  readonly orgId: string;
  /** The Task as the graph knows it, which is shown until the whole Task has been read. */
  readonly task: WorkGraphTask;
  readonly facts: readonly TaskFact[];
  /** Keep to one line that scrolls sideways, in place of as many lines as it takes. */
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
    return (
      <WorkGraphProperties
        task={task}
        facts={facts}
        oneLine={oneLine}
        project={null}
        type={type}
      />
    );
  }
  return (
    <Controls
      orgId={orgId}
      task={detail.task}
      detail={detail}
      oneLine={oneLine}
      type={type}
    />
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
  const field = { model, triggerClassName: CONTROL };
  const row = (
    <div
      role="group"
      aria-label="Task properties"
      className={
        oneLine
          ? 'text-body-medium flex items-center gap-2 px-4'
          : 'text-body-medium flex flex-wrap items-center gap-2'
      }
    >
      <StatusField {...field} />
      <PriorityField {...field} />
      <AssigneeField {...field} />
      <DueField {...field} />
      <ProjectField {...field} />
      {task.milestoneId ? <MilestoneField {...field} /> : null}
      {task.programId ? <ProgramField {...field} /> : null}
      {task.cycleId ? <CycleField {...field} /> : null}
      {task.estimate != null && hasEstimate(model.secondary.estimationScale) ? (
        <EstimateField {...field} />
      ) : null}
      {task.labels.length > 0 ? <LabelsField {...field} /> : null}
      {type}
    </div>
  );
  if (!oneLine) return row;
  return (
    <ScrollFade axis="x" className="-mx-4">
      {row}
    </ScrollFade>
  );
}
