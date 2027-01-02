'use client';

/** Shared atomic bulk Properties editor for homogeneous Project and Task canvas selections. */
import {
  type ComposerOptionKind,
  useComposerOptions,
} from '@/components/pickers/use-composer-options';
import { useStatusRegistry } from '@/components/statuses/status-registry';
import type { CanvasPropertySnapshot } from '@/lib/actions';
import { useEstimationScale } from '@/lib/use-estimation-scale';
import { useFiscalYearStartMonth } from '@/lib/use-fiscal-year-start-month';

import { useCanvasCommandContext } from './canvas-command-context';
import {
  CANVAS_PROPERTY_OPTION_KINDS,
  type CanvasScalarFeedbackValue,
  type ProjectPropertySnapshot,
  resolveScalarValueLabel,
  type TaskPropertySnapshot,
  titleCase,
} from './canvas-properties-fields';
import {
  aggregateAssociation,
  buildAssociationCommand,
  buildAssociationRemovalCommand,
  buildScalarCommand,
  commonNonNullValue,
  compatibleLabels,
  guardCanvasPropertySelection,
  type CanvasScalarProperty,
} from './canvas-properties-model';
import { CanvasProjectProperties } from './canvas-project-properties';
import { CanvasTaskProperties } from './canvas-task-properties';
import { canvasCommandId } from './use-canvas-command-history';

/** Props for {@link CanvasPropertiesEditor}. */
export interface CanvasPropertiesEditorProps {
  /** Active snapshots derived from the selected object ids. */
  readonly snapshots: readonly CanvasPropertySnapshot[];
}

/** Render the complete approved catalog and issue every mutation through one canvas command. */
export default function CanvasPropertiesEditor({
  snapshots,
}: CanvasPropertiesEditorProps): React.JSX.Element {
  const commands = useCanvasCommandContext();
  const guard = guardCanvasPropertySelection(snapshots);
  const selectedCount = commands?.selectedObjects.length ?? snapshots.length;
  const selectionIssue = selectionIssueMessage(selectedCount, snapshots.length, guard);
  const organizationId = snapshots[0]?.organizationId ?? '';
  const tasks = snapshots.filter(
    (snapshot): snapshot is TaskPropertySnapshot => snapshot.kind === 'task',
  );
  const selectionProjectId = sharedProjectId(tasks);
  const options = useComposerOptions(
    organizationId,
    CANVAS_PROPERTY_OPTION_KINDS,
    organizationId.length > 0,
    selectionProjectId,
  );
  const registry = useStatusRegistry();
  const estimation = useEstimationScale(organizationId, organizationId.length > 0);
  const planning = useFiscalYearStartMonth(organizationId, organizationId.length > 0);
  const disabled =
    commands === null || !commands.canEdit || commands.pending || selectionIssue !== null;
  const optionDisabled = (kind: ComposerOptionKind): boolean =>
    disabled || options.loading || options.failedKinds.has(kind);
  const first = snapshots[0];

  if (first === undefined) {
    return <p className="text-body-medium text-on-surface-variant">{selectionIssue}</p>;
  }

  const kind = first.kind;
  const subject =
    selectedCount === 1
      ? (commands?.selectedObjects[0]?.title ?? (kind === 'task' ? 'Task' : 'Project'))
      : `${String(selectedCount)} ${kind === 'task' ? 'tasks' : 'projects'}`;
  const subjectVerb = selectedCount === 1 ? 'is' : 'are';
  const hasVerb = selectedCount === 1 ? 'has' : 'have';

  const onExecuteScalar = (
    property: CanvasScalarProperty,
    value: CanvasScalarFeedbackValue,
    label: string,
  ): void => {
    if (commands === null || disabled) return;
    const valueLabel = resolveScalarValueLabel({
      property,
      value,
      label,
      snapshots,
      options,
      registry,
      fiscalYearStartMonth: planning.fiscalYearStartMonth,
    });
    const isStatus = label.toLowerCase() === 'status';
    void commands.execute(buildScalarCommand(snapshots, property, value, canvasCommandId()), {
      historyLabel: `Change ${label}`,
      title: `${titleCase(label)} changed`,
      detail: isStatus
        ? `${subject} ${subjectVerb} now ${valueLabel}`
        : `${subject} ${subjectVerb} now set to ${valueLabel}`,
      unchangedTitle: `${titleCase(label)} unchanged`,
      unchangedDetail: isStatus
        ? `${subject} ${subjectVerb} already ${valueLabel}`
        : `${subject} ${subjectVerb} already set to ${valueLabel}`,
    });
  };

  const onExecuteAssociation = (
    association: 'label' | 'initiative',
    id: string,
    label: string,
  ): void => {
    if (commands === null || disabled) return;
    void commands.execute(buildAssociationCommand(snapshots, association, id, canvasCommandId()), {
      historyLabel: `Add ${label}`,
      title: `${titleCase(association)} added`,
      detail: `${subject} now ${hasVerb} ${label}`,
      unchangedTitle: `${titleCase(association)} unchanged`,
      unchangedDetail: `${subject} already ${hasVerb} ${label}`,
    });
  };

  const onRemoveAssociation = (
    association: 'label' | 'initiative',
    id: string,
    label: string,
  ): void => {
    if (commands === null || disabled) return;
    void commands.execute(
      buildAssociationRemovalCommand(snapshots, association, id, canvasCommandId()),
      {
        historyLabel: `Remove ${label}`,
        title: `${titleCase(association)} removed`,
        detail: `${subject} no longer ${hasVerb} ${label}`,
        unchangedTitle: `${titleCase(association)} unchanged`,
        unchangedDetail: `${subject} did not ${hasVerb} ${label}`,
      },
    );
  };

  const labelRecords = compatibleLabels(snapshots, options.labels);
  const validLabelIds = new Set<string>(labelRecords.map(({ id }) => id));
  const validLabelOptions = options.labelOptions.filter(
    ({ value }) =>
      validLabelIds.has(value) ||
      aggregateAssociation(snapshots, value, (snapshot) => snapshot.labelIds) !== 'none',
  );
  const removeOnlyLabelIds = new Set(
    validLabelOptions.filter(({ value }) => !validLabelIds.has(value)).map(({ value }) => value),
  );

  const sectionProps = {
    organizationId,
    selectionIssue,
    options,
    registry,
    validLabelOptions,
    removeOnlyLabelIds,
    disabled,
    optionDisabled,
    onExecuteScalar,
    onExecuteAssociation,
    onRemoveAssociation,
  };

  if (first.kind === 'task') {
    return (
      <CanvasTaskProperties
        {...sectionProps}
        tasks={tasks}
        selectionProjectId={selectionProjectId}
        estimation={estimation}
      />
    );
  }

  const projects = snapshots.filter(
    (snapshot): snapshot is ProjectPropertySnapshot => snapshot.kind === 'project',
  );
  return <CanvasProjectProperties {...sectionProps} projects={projects} planning={planning} />;
}

function selectionIssueMessage(
  selectedCount: number,
  snapshotCount: number,
  guard: ReturnType<typeof guardCanvasPropertySelection>,
): string | null {
  if (selectedCount > 500) return 'Properties supports at most 500 selected objects.';
  if (selectedCount !== snapshotCount) return 'The selection is no longer available.';
  return guard.ok ? null : guard.reason;
}

/**
 * The one Project every selected Task belongs to, or `null` when they disagree or there are none.
 *
 * @remarks
 * Milestones belong to a Project, so a selection spanning several has no milestone set to offer.
 * The empty check prevents `commonNonNullValue` from reading past an empty array.
 */
function sharedProjectId(tasks: readonly TaskPropertySnapshot[]): string | null {
  return tasks.length === 0 ? null : commonNonNullValue(tasks, (task) => task.projectId);
}
