'use client';

/** Bulk property controls for homogeneous Task canvas selections. */
import { DatePicker, EntityPicker, EnumPicker } from '@docket/ui/components';

import { WorkspaceActorPicker } from '@/components/people/workspace-actor-picker';
import { FutureCyclePicker } from '@/components/pickers/future-cycle-picker';
import { milestoneOptions, PRIORITY_OPTIONS, statusOptions } from '@/components/pickers/options';
import { EstimatePicker } from '@/components/task-detail/EstimatePicker';
import type { EstimationScaleState } from '@/lib/use-estimation-scale';

import {
  AssociationField,
  type CanvasPropertiesSectionProps,
  MixedClearButton,
  PropertyField,
  scalarPlaceholder,
  scalarValue,
  type TaskPropertySnapshot,
} from './canvas-properties-fields';
import { SelectionIssue, SourceError } from './canvas-properties-feedback';
import {
  aggregateScalar,
  commonNonNullValue,
  intersectTaskStatusKeys,
  type ScalarAggregation,
} from './canvas-properties-model';

/** Props for {@link CanvasTaskProperties}. */
export interface CanvasTaskPropertiesProps extends CanvasPropertiesSectionProps {
  readonly tasks: readonly TaskPropertySnapshot[];
  readonly selectionProjectId: string | null;
  readonly estimation: EstimationScaleState;
}

/** Render the bulk Properties controls for one or more selected Tasks. */
export function CanvasTaskProperties(props: CanvasTaskPropertiesProps): React.JSX.Element {
  const {
    tasks,
    selectionIssue,
    options,
    estimation,
    validLabelOptions,
    removeOnlyLabelIds,
    disabled,
    optionDisabled,
    onExecuteScalar,
    onExecuteAssociation,
    onRemoveAssociation,
  } = props;
  const estimate = aggregateScalar(tasks, (task) => task.estimate);

  return (
    <>
      <SelectionIssue message={selectionIssue} />
      {options.error != null ? (
        <SourceError
          message={options.error}
          retryLabel="Retry property choices"
          onRetry={options.retry}
        />
      ) : null}
      <TaskClassificationFields {...props} />
      <TaskHierarchyFields {...props} />
      <AssociationField
        label="Labels"
        noun="Task"
        snapshots={tasks}
        options={validLabelOptions}
        association="label"
        read={(snapshot) => snapshot.labelIds}
        disabled={optionDisabled('labels')}
        onToggle={onExecuteAssociation}
        removeOnlyIds={removeOnlyLabelIds}
        onRemove={onRemoveAssociation}
      />
      <TaskScheduleFields {...props} />
      <TaskEstimateField
        estimation={estimation}
        estimate={estimate}
        disabled={disabled}
        onChange={(value) => {
          onExecuteScalar('estimate', value, 'estimate');
        }}
      />
    </>
  );
}

interface TaskEstimateFieldProps {
  readonly estimation: EstimationScaleState;
  readonly estimate: ScalarAggregation<number | null>;
  readonly disabled: boolean;
  readonly onChange: (value: number | null) => void;
}

function TaskClassificationFields({
  tasks,
  options,
  registry,
  disabled,
  optionDisabled,
  onExecuteScalar,
}: CanvasTaskPropertiesProps): React.JSX.Element {
  const state = aggregateScalar(tasks, (task) => task.state);
  const priority = aggregateScalar(tasks, (task) => task.priority);
  const assignee = aggregateScalar(tasks, (task) => task.assigneeId);
  const statusKeySet = new Set(
    intersectTaskStatusKeys(tasks, (teamId) =>
      registry.statusesFor('task', teamId).map(({ key }) => key),
    ),
  );
  const statusPickerOptions = statusOptions(
    registry.statusesFor('task', tasks[0]?.teamId).filter(({ key }) => statusKeySet.has(key)),
  );

  return (
    <>
      <PropertyField label="Status">
        <EnumPicker
          options={statusPickerOptions}
          value={scalarValue(state)}
          onChange={(value) => {
            if (value !== null) onExecuteScalar('state', value, 'status');
          }}
          placeholder={scalarPlaceholder(state, 'Set status')}
          ariaLabel="Status"
          disabled={disabled || !registry.loaded || registry.error != null}
        />
        {registry.error != null ? (
          <SourceError
            message={registry.error}
            retryLabel="Retry statuses"
            onRetry={registry.retry}
          />
        ) : null}
      </PropertyField>
      <PropertyField label="Priority">
        <EnumPicker
          options={PRIORITY_OPTIONS}
          value={scalarValue(priority)}
          onChange={(value) => {
            if (value !== null) onExecuteScalar('priority', value, 'priority');
          }}
          placeholder={scalarPlaceholder(priority, 'Set priority')}
          ariaLabel={priority.state === 'mixed' ? 'Priority — Mixed' : 'Priority'}
          disabled={disabled}
        />
      </PropertyField>
      <PropertyField label="Assignee">
        <WorkspaceActorPicker
          options={options.actorOptions}
          value={scalarValue(assignee)}
          onChange={(value) => {
            onExecuteScalar('assigneeId', value, 'assignee');
          }}
          placeholder={scalarPlaceholder(assignee, 'Assign')}
          clearLabel="Unassigned"
          ariaLabel="Assignee"
          disabled={optionDisabled('actors')}
        />
      </PropertyField>
    </>
  );
}

function TaskHierarchyFields({
  tasks,
  organizationId,
  selectionProjectId,
  options,
  disabled,
  optionDisabled,
  onExecuteScalar,
}: CanvasTaskPropertiesProps): React.JSX.Element {
  const project = aggregateScalar(tasks, (task) => task.projectId);
  const program = aggregateScalar(tasks, (task) => task.programId);
  const milestone = aggregateScalar(tasks, (task) => task.milestoneId);
  const cycle = aggregateScalar(tasks, (task) => task.cycleId);
  const teamId = commonNonNullValue(tasks, (task) => task.teamId);
  const milestoneChoices = milestoneOptions(options.milestones, options.milestoneDisplays);
  const milestoneEmpty =
    selectionProjectId === null ? 'Select Tasks in one Project' : 'Set milestone';

  return (
    <>
      <PropertyField label="Project">
        <EntityPicker
          options={options.projectOptions}
          value={scalarValue(project)}
          onChange={(value) => {
            onExecuteScalar('projectId', value, 'Project');
          }}
          placeholder={scalarPlaceholder(project, 'Set Project')}
          clearLabel="No Project"
          ariaLabel="Project"
          disabled={optionDisabled('projects')}
        />
      </PropertyField>
      <PropertyField label="Program">
        <EntityPicker
          options={options.programOptions}
          value={scalarValue(program)}
          onChange={(value) => {
            onExecuteScalar('programId', value, 'Program');
          }}
          placeholder={scalarPlaceholder(program, 'Set Program')}
          clearLabel="No Program"
          ariaLabel="Program"
          disabled={optionDisabled('programs')}
        />
      </PropertyField>
      <PropertyField label="Milestone">
        <EntityPicker
          options={milestoneChoices}
          value={scalarValue(milestone)}
          onChange={(value) => {
            onExecuteScalar('milestoneId', value, 'milestone');
          }}
          placeholder={scalarPlaceholder(milestone, milestoneEmpty)}
          clearLabel="No milestone"
          ariaLabel="Milestone"
          disabled={optionDisabled('milestones')}
        />
      </PropertyField>
      <TaskCycleField
        organizationId={organizationId}
        teamId={teamId}
        cycle={cycle}
        displays={options.cycleDisplays}
        disabled={disabled}
        onChange={(value) => {
          onExecuteScalar('cycleId', value, 'cycle');
        }}
      />
    </>
  );
}

interface TaskCycleFieldProps {
  readonly organizationId: string;
  readonly teamId: string | null;
  readonly cycle: ScalarAggregation<string | null>;
  readonly displays: CanvasTaskPropertiesProps['options']['cycleDisplays'];
  readonly disabled: boolean;
  readonly onChange: (value: string | null) => void;
}

function TaskCycleField({
  organizationId,
  teamId,
  cycle,
  displays,
  disabled,
  onChange,
}: TaskCycleFieldProps): React.JSX.Element {
  return (
    <PropertyField label="Cycle">
      {teamId ? (
        <FutureCyclePicker
          orgId={organizationId}
          teamId={teamId}
          value={scalarValue(cycle)}
          onChange={onChange}
          displays={displays}
          placeholder={scalarPlaceholder(cycle, 'Set cycle')}
          disabled={disabled}
        />
      ) : (
        <span className="text-on-surface-variant text-body-medium px-2 py-1.5">
          Select Tasks on one Team
        </span>
      )}
    </PropertyField>
  );
}

function TaskScheduleFields({
  tasks,
  disabled,
  onExecuteScalar,
}: CanvasTaskPropertiesProps): React.JSX.Element {
  const start = aggregateScalar(tasks, (task) => task.startDate);
  const due = aggregateScalar(tasks, (task) => task.dueDate);

  return (
    <>
      <PropertyField label="Anticipated start date">
        <DatePicker
          value={scalarValue(start)}
          onChange={(value) => {
            onExecuteScalar('startDate', value, 'anticipated start date');
          }}
          placeholder={scalarPlaceholder(start, 'Set anticipated start')}
          ariaLabel="Anticipated start date"
          disabled={disabled}
        />
        {start.state === 'mixed' ? (
          <MixedClearButton
            label="Clear anticipated start date for all"
            disabled={disabled}
            onClear={() => {
              onExecuteScalar('startDate', null, 'anticipated start date');
            }}
          />
        ) : null}
      </PropertyField>
      <PropertyField label="Due date">
        <DatePicker
          value={scalarValue(due)}
          onChange={(value) => {
            onExecuteScalar('dueDate', value, 'due date');
          }}
          placeholder={scalarPlaceholder(due, 'Set due date')}
          ariaLabel="Due date"
          disabled={disabled}
        />
        {due.state === 'mixed' ? (
          <MixedClearButton
            label="Clear due date for all"
            disabled={disabled}
            onClear={() => {
              onExecuteScalar('dueDate', null, 'due date');
            }}
          />
        ) : null}
      </PropertyField>
    </>
  );
}

function TaskEstimateField({
  estimation,
  estimate,
  disabled,
  onChange,
}: TaskEstimateFieldProps): React.JSX.Element {
  return (
    <PropertyField label="Estimate">
      {estimation.loading ? (
        <p className="text-body-medium text-on-surface-variant">Loading estimation scale…</p>
      ) : estimation.error != null ? (
        <SourceError
          message={estimation.error}
          retryLabel="Retry estimation settings"
          onRetry={estimation.retry}
        />
      ) : estimation.scale === null || estimation.scale === 'none' ? (
        <p className="text-body-medium text-on-surface-variant">
          Estimation is disabled for this workspace.
        </p>
      ) : (
        <>
          {estimate.state === 'mixed' ? (
            <span className="text-body-medium text-on-surface-variant">Mixed</span>
          ) : null}
          <EstimatePicker
            scale={estimation.scale}
            value={scalarValue(estimate)}
            onChange={onChange}
            disabled={disabled}
          />
        </>
      )}
    </PropertyField>
  );
}
