'use client';

/** Shared field primitives and pure value helpers for the canvas bulk Properties editor. */
import type { PlanningTimeframe } from '@docket/work/planning-timeframe';
import type { PickerOption } from '@docket/ui/components';
import { Button, Checkbox, Surface } from '@docket/ui/primitives';
import type { ReactNode } from 'react';

import { formatWindow } from '@/components/cycles/format-window';
import {
  cycleOptions,
  HEALTH_OPTIONS,
  milestoneOptions,
  PRIORITY_OPTIONS,
  statusOptions,
} from '@/components/pickers/options';
import type {
  ComposerOptionKind,
  ComposerOptions,
} from '@/components/pickers/use-composer-options';
import type { StatusRegistry } from '@/components/statuses/status-registry';
import type { CanvasPropertySnapshot } from '@/lib/actions';
import { formatPlanningTimeframe, toPlanningTimeframe } from '@/lib/planning-timeframe';

import {
  aggregateAssociation,
  type AssociationAggregation,
  type CanvasScalarProperty,
  type ScalarAggregation,
} from './canvas-properties-model';

/** Option sources requested by the canvas bulk Properties editor. */
export const CANVAS_PROPERTY_OPTION_KINDS = [
  'actors',
  'projects',
  'programs',
  'initiatives',
  'labels',
  'cycles',
  'milestones',
  'teams',
] as const satisfies readonly ComposerOptionKind[];

/** Task-scoped property snapshot alias. */
export type TaskPropertySnapshot = Extract<CanvasPropertySnapshot, { kind: 'task' }>;

/** Project-scoped property snapshot alias. */
export type ProjectPropertySnapshot = Extract<CanvasPropertySnapshot, { kind: 'project' }>;

/** Serialized timeframe value dispatched through the bulk scalar command. */
export interface TimeframeCommandValue {
  readonly date: string | null;
  readonly resolution: PlanningTimeframe['resolution'];
}

/** Allowed scalar values accepted by canvas property commands. */
export type CanvasScalarFeedbackValue = string | number | null | TimeframeCommandValue;

/** Callback that executes one atomic scalar replacement command. */
export type ExecuteScalarCommand = (
  property: CanvasScalarProperty,
  value: CanvasScalarFeedbackValue,
  label: string,
) => void;

/** Callback that toggles or removes one association across the selection. */
export type ExecuteAssociationCommand = (
  association: 'label' | 'initiative',
  id: string,
  label: string,
) => void;

/** Shared inputs passed to both Task and Project bulk property sections. */
export interface CanvasPropertiesSectionProps {
  readonly organizationId: string;
  readonly selectionIssue: string | null;
  readonly options: ComposerOptions;
  readonly registry: StatusRegistry;
  readonly validLabelOptions: readonly PickerOption[];
  readonly removeOnlyLabelIds: ReadonlySet<string>;
  readonly disabled: boolean;
  readonly optionDisabled: (kind: ComposerOptionKind) => boolean;
  readonly onExecuteScalar: ExecuteScalarCommand;
  readonly onExecuteAssociation: ExecuteAssociationCommand;
  readonly onRemoveAssociation: ExecuteAssociationCommand;
}

/** Props for {@link PropertyField}. */
export interface PropertyFieldProps {
  readonly label: string;
  readonly children: ReactNode;
}

/** Props for {@link AssociationField}. */
export interface AssociationFieldProps {
  readonly label: string;
  readonly noun: 'Task' | 'Project';
  readonly snapshots: readonly CanvasPropertySnapshot[];
  readonly options: readonly PickerOption[];
  readonly association: 'label' | 'initiative';
  readonly read: (snapshot: CanvasPropertySnapshot) => readonly string[];
  readonly disabled: boolean;
  readonly onToggle: ExecuteAssociationCommand;
  readonly removeOnlyIds?: ReadonlySet<string> | undefined;
  readonly onRemove: ExecuteAssociationCommand;
}

/** Props for {@link MixedClearButton}. */
export interface MixedClearButtonProps {
  readonly label: string;
  readonly disabled: boolean;
  readonly onClear: () => void;
}

/** Inputs for {@link resolveScalarValueLabel}. */
export interface ScalarValueLabelInput {
  readonly property: CanvasScalarProperty;
  readonly value: CanvasScalarFeedbackValue;
  readonly label: string;
  readonly snapshots: readonly CanvasPropertySnapshot[];
  readonly options: ComposerOptions;
  readonly registry: StatusRegistry;
  readonly fiscalYearStartMonth: number;
}

/** Labeled property group wrapper used by every control in the bulk editor. */
export function PropertyField({ label, children }: PropertyFieldProps): React.JSX.Element {
  return (
    <div role="group" aria-label={`${label} property`} className="grid gap-1 py-1">
      <span className="text-label-large text-on-surface-variant">{label}</span>
      {children}
    </div>
  );
}

/** Secondary clear button shown when a date or timeframe selection has mixed values. */
export function MixedClearButton({
  label,
  disabled,
  onClear,
}: MixedClearButtonProps): React.JSX.Element {
  return (
    <Button type="button" size="sm" variant="ghost" disabled={disabled} onClick={onClear}>
      {label}
    </Button>
  );
}

/** Tri-state checklist control for bulk label and initiative associations. */
export function AssociationField({
  label,
  noun,
  snapshots,
  options,
  association,
  read,
  disabled,
  onToggle,
  removeOnlyIds,
  onRemove,
}: AssociationFieldProps): React.JSX.Element {
  const plural = snapshots.length === 1 ? noun : `${noun}s`;
  return (
    <PropertyField label={label}>
      <Surface tone="card" className="max-h-40 overflow-y-auto rounded-lg p-1">
        {options.length === 0 ? (
          <p className="text-body-medium text-on-surface-variant px-2 py-1">No valid choices.</p>
        ) : (
          options.map((option) => {
            const state = aggregateAssociation(snapshots, option.value, read);
            const removeOnly = state === 'some' && removeOnlyIds?.has(option.value) === true;
            return (
              <div
                key={option.value}
                className="hover:bg-surface-container-high flex min-h-10 items-start gap-2 rounded-md px-2 py-1.5"
              >
                <Checkbox
                  checked={state === 'all'}
                  indeterminate={state === 'some'}
                  disabled={disabled || removeOnly}
                  aria-label={`${option.label} — ${state}`}
                  onChange={() => {
                    onToggle(association, option.value, option.label);
                  }}
                />
                <span className="min-w-0">
                  <span className="text-body-medium text-on-surface flex items-center gap-2">
                    {option.icon}
                    {option.label}
                  </span>
                  <span className="text-body-medium text-on-surface-variant block">
                    {associationCopy(state, plural, option.label, removeOnly)}
                  </span>
                </span>
                {removeOnly ? (
                  <Button
                    type="button"
                    size="sm"
                    variant="ghost"
                    disabled={disabled}
                    aria-label={`Remove ${option.label} from selected`}
                    onClick={() => {
                      onRemove(association, option.value, option.label);
                    }}
                  >
                    Remove from selected
                  </Button>
                ) : null}
              </div>
            );
          })
        )}
      </Surface>
    </PropertyField>
  );
}

/** Return the common scalar value, or `null` when the selection is mixed. */
export function scalarValue<T>(aggregation: ScalarAggregation<T>): T | null {
  return aggregation.state === 'same' ? aggregation.value : null;
}

/** Return `"Mixed"` for disagreeing selections, otherwise the field placeholder. */
export function scalarPlaceholder<T>(
  aggregation: ScalarAggregation<T>,
  placeholder: string,
): string {
  return aggregation.state === 'mixed' ? 'Mixed' : placeholder;
}

/** Convert a nullable {@link PlanningTimeframe} into the bulk command wire value. */
export function timeframeCommandValue(value: PlanningTimeframe | null): TimeframeCommandValue {
  return value === null
    ? { date: null, resolution: null }
    : { date: value.date, resolution: value.resolution };
}

/** Value equality check for two nullable {@link PlanningTimeframe} records. */
export function sameTimeframe(
  left: PlanningTimeframe | null,
  right: PlanningTimeframe | null,
): boolean {
  return (
    left?.date === right?.date &&
    left?.resolution === right?.resolution &&
    left?.fiscalYearStartMonth === right?.fiscalYearStartMonth
  );
}

/** Capitalize the first character of a feedback label. */
export function titleCase(value: string): string {
  return value.charAt(0).toUpperCase() + value.slice(1);
}

/** Resolve a human-readable label for a bulk scalar command value for toast feedback. */
export function resolveScalarValueLabel({
  property,
  value,
  label,
  snapshots,
  options,
  registry,
  fiscalYearStartMonth,
}: ScalarValueLabelInput): string {
  if (value === null || (typeof value === 'object' && value.date === null)) {
    return `No ${label}`;
  }
  const fieldOptions = pickerOptionsForProperty(property, snapshots, options, registry);
  const option = fieldOptions.find(({ value: optionValue }) => optionValue === value);
  if (option !== undefined) return option.label;
  if (typeof value === 'object') {
    return (
      formatPlanningTimeframe(
        toPlanningTimeframe(value.date, value.resolution, fiscalYearStartMonth),
      ) ?? `No ${label}`
    );
  }
  return typeof value === 'string' ? humanizeValue(value) : value.toString();
}

function associationCopy(
  state: AssociationAggregation,
  plural: string,
  optionLabel: string,
  removeOnly: boolean,
): string {
  if (state === 'all') {
    return `All selected ${plural} have ${optionLabel}. Clear to remove it from all.`;
  }
  if (state === 'some') {
    return removeOnly
      ? `Some selected ${plural} have ${optionLabel}. It is not valid for the full selection.`
      : `Some selected ${plural} have ${optionLabel}. Select to add it to all.`;
  }
  return `No selected ${plural} have ${optionLabel}. Select to add it to all.`;
}

function pickerOptionsForProperty(
  property: CanvasScalarProperty,
  snapshots: readonly CanvasPropertySnapshot[],
  options: ComposerOptions,
  registry: StatusRegistry,
): readonly PickerOption[] {
  switch (property) {
    case 'state':
      return statusOptions(
        snapshots.flatMap((snapshot) =>
          snapshot.kind === 'task' ? registry.statusesFor('task', snapshot.teamId) : [],
        ),
      );
    case 'status':
      return statusOptions(registry.statusesFor('project'));
    case 'priority':
      return PRIORITY_OPTIONS;
    case 'health':
      return HEALTH_OPTIONS;
    case 'assigneeId':
      return options.actorOptions;
    case 'leadId':
      return options.memberOptions;
    case 'projectId':
      return options.projectOptions;
    case 'programId':
      return options.programOptions;
    case 'milestoneId':
      return milestoneOptions(options.milestones, options.milestoneDisplays);
    case 'cycleId':
      return cycleOptions(options.cycles, formatWindow, options.cycleDisplays);
    case 'teamId':
      return options.teamOptions;
    default:
      return [];
  }
}

function humanizeValue(value: string): string {
  const words = value.replaceAll(/[_-]+/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
