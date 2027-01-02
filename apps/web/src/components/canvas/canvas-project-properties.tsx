'use client';

/** Bulk property controls for homogeneous Project canvas selections. */
import type { PlanningTimeframe } from '@docket/work/planning-timeframe';
import { EntityPicker, EnumPicker, TimeframePicker } from '@docket/ui/components';

import { WorkspaceActorPicker } from '@/components/people/workspace-actor-picker';
import { HEALTH_OPTIONS, PRIORITY_OPTIONS, statusOptions } from '@/components/pickers/options';
import type { FiscalYearStartMonthState } from '@/lib/use-fiscal-year-start-month';

import {
  AssociationField,
  type CanvasPropertiesSectionProps,
  MixedClearButton,
  type ProjectPropertySnapshot,
  PropertyField,
  sameTimeframe,
  scalarPlaceholder,
  scalarValue,
  timeframeCommandValue,
} from './canvas-properties-fields';
import { SelectionIssue, SourceError } from './canvas-properties-feedback';
import { aggregateScalar, type ScalarAggregation } from './canvas-properties-model';

/** Props for {@link CanvasProjectProperties}. */
export interface CanvasProjectPropertiesProps extends CanvasPropertiesSectionProps {
  readonly projects: readonly ProjectPropertySnapshot[];
  readonly planning: FiscalYearStartMonthState;
}

/** Render the bulk Properties controls for one or more selected Projects. */
export function CanvasProjectProperties(props: CanvasProjectPropertiesProps): React.JSX.Element {
  const {
    projects,
    selectionIssue,
    options,
    planning,
    validLabelOptions,
    removeOnlyLabelIds,
    optionDisabled,
    onExecuteAssociation,
    onRemoveAssociation,
  } = props;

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
      <ProjectClassificationFields {...props} />
      <ProjectScopeFields {...props} />
      <AssociationField
        label="Initiatives"
        noun="Project"
        snapshots={projects}
        options={options.initiativeOptions}
        association="initiative"
        read={(snapshot) => (snapshot.kind === 'project' ? snapshot.initiativeIds : [])}
        disabled={optionDisabled('initiatives')}
        onToggle={onExecuteAssociation}
        onRemove={onRemoveAssociation}
      />
      <AssociationField
        label="Labels"
        noun="Project"
        snapshots={projects}
        options={validLabelOptions}
        association="label"
        read={(snapshot) => snapshot.labelIds}
        disabled={optionDisabled('labels')}
        onToggle={onExecuteAssociation}
        removeOnlyIds={removeOnlyLabelIds}
        onRemove={onRemoveAssociation}
      />
      <ProjectTimeframeFields {...props} />
      {planning.error != null ? (
        <SourceError
          message={planning.error}
          retryLabel="Retry planning settings"
          onRetry={planning.retry}
        />
      ) : null}
    </>
  );
}

interface ProjectTimeframeFieldProps {
  readonly label: string;
  readonly edge: 'start' | 'target';
  readonly aggregation: ScalarAggregation<PlanningTimeframe | null>;
  readonly planning: FiscalYearStartMonthState;
  readonly disabled: boolean;
  readonly onChange: (value: PlanningTimeframe | null) => void;
  readonly onClear: () => void;
}

function ProjectClassificationFields({
  projects,
  registry,
  disabled,
  onExecuteScalar,
}: CanvasProjectPropertiesProps): React.JSX.Element {
  const status = aggregateScalar(projects, (project) => project.status);
  const health = aggregateScalar(projects, (project) => project.health);
  const priority = aggregateScalar(projects, (project) => project.priority);

  return (
    <>
      <PropertyField label="Status">
        <EnumPicker
          options={statusOptions(registry.statusesFor('project'))}
          value={scalarValue(status)}
          onChange={(value) => {
            if (value !== null) onExecuteScalar('status', value, 'status');
          }}
          placeholder={scalarPlaceholder(status, 'Set status')}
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
      <PropertyField label="Health">
        <EnumPicker
          options={HEALTH_OPTIONS}
          value={scalarValue(health)}
          onChange={(value) => {
            onExecuteScalar('health', value, 'health');
          }}
          placeholder={scalarPlaceholder(health, 'Set health')}
          clearLabel="No health"
          ariaLabel="Health"
          disabled={disabled}
        />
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
    </>
  );
}

function ProjectScopeFields({
  projects,
  options,
  optionDisabled,
  onExecuteScalar,
}: CanvasProjectPropertiesProps): React.JSX.Element {
  const lead = aggregateScalar(projects, (project) => project.leadId);
  const team = aggregateScalar(projects, (project) => project.teamId);
  const program = aggregateScalar(projects, (project) => project.programId);

  return (
    <>
      <PropertyField label="Lead">
        <WorkspaceActorPicker
          options={options.memberOptions}
          value={scalarValue(lead)}
          onChange={(value) => {
            onExecuteScalar('leadId', value, 'lead');
          }}
          placeholder={scalarPlaceholder(lead, 'Set lead')}
          clearLabel="No lead"
          ariaLabel="Lead"
          disabled={optionDisabled('actors')}
        />
      </PropertyField>
      <PropertyField label="Team">
        <EntityPicker
          options={options.teamOptions}
          value={scalarValue(team)}
          onChange={(value) => {
            onExecuteScalar('teamId', value, 'Team');
          }}
          placeholder={scalarPlaceholder(team, 'Set Team')}
          clearLabel="No Team"
          ariaLabel="Team"
          disabled={optionDisabled('teams')}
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
    </>
  );
}

function ProjectTimeframeFields({
  projects,
  planning,
  disabled,
  onExecuteScalar,
}: CanvasProjectPropertiesProps): React.JSX.Element {
  const start = aggregateScalar(projects, (project) => project.startTimeframe, sameTimeframe);
  const target = aggregateScalar(projects, (project) => project.targetTimeframe, sameTimeframe);

  return (
    <>
      <ProjectTimeframeField
        label="Start timeframe"
        edge="start"
        aggregation={start}
        planning={planning}
        disabled={disabled}
        onChange={(value) => {
          onExecuteScalar('startTimeframe', timeframeCommandValue(value), 'start timeframe');
        }}
        onClear={() => {
          onExecuteScalar('startTimeframe', { date: null, resolution: null }, 'start timeframe');
        }}
      />
      <ProjectTimeframeField
        label="Target timeframe"
        edge="target"
        aggregation={target}
        planning={planning}
        disabled={disabled}
        onChange={(value) => {
          onExecuteScalar('targetTimeframe', timeframeCommandValue(value), 'target timeframe');
        }}
        onClear={() => {
          onExecuteScalar('targetTimeframe', { date: null, resolution: null }, 'target timeframe');
        }}
      />
    </>
  );
}

function ProjectTimeframeField({
  label,
  edge,
  aggregation,
  planning,
  disabled,
  onChange,
  onClear,
}: ProjectTimeframeFieldProps): React.JSX.Element {
  const controlDisabled = disabled || planning.loading || planning.error != null;
  const clearLabel = `Clear ${label.toLowerCase()} for all`;
  return (
    <PropertyField label={label}>
      {aggregation.state === 'mixed' ? (
        <span className="text-body-medium text-on-surface-variant">Mixed</span>
      ) : null}
      <TimeframePicker
        label={label}
        value={scalarValue(aggregation)}
        fiscalYearStartMonth={planning.fiscalYearStartMonth}
        edge={edge}
        onChange={onChange}
        disabled={controlDisabled}
      />
      {aggregation.state === 'mixed' ? (
        <MixedClearButton label={clearLabel} disabled={controlDisabled} onClear={onClear} />
      ) : null}
    </PropertyField>
  );
}
