'use client';

/**
 * `components/plan-canvas/plan-inspector-fields` — date, resolution, cadence, and estimate rows.
 */
import type { PickerOption } from '@docket/ui/components';
import { DatePicker, EnumPicker } from '@docket/ui/components';
import { InitiativeUpdateCadence } from '@docket/work/initiative-contract';
import { DateResolution } from '@docket/work/planning-timeframe';
import type { PlanNode } from '@docket/work/plan-draft-contract';
import type { JSX } from 'react';

import { FIELD_TRIGGER, PlanFieldRow } from './plan-assignment-fields';
import { CommitText } from './plan-commit-text';

const CADENCE_OPTIONS: readonly PickerOption[] = InitiativeUpdateCadence.options.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

const RESOLUTION_OPTIONS: readonly PickerOption[] = DateResolution.options.map((value) => ({
  value,
  label: value.charAt(0).toUpperCase() + value.slice(1),
}));

interface DateField {
  readonly key: 'targetDate' | 'dueDate';
  readonly label: string;
  readonly placeholder: string;
}

function dateField(kind: PlanNode['kind']): DateField | null {
  if (kind === 'task') return { key: 'dueDate', label: 'Due', placeholder: 'Set due date' };
  if (kind === 'program') return null;
  return { key: 'targetDate', label: 'Target', placeholder: 'Set target date' };
}

/** Props for schedule and estimate field groups. */
export interface PlanNodeFieldGroupProps {
  readonly node: PlanNode;
  readonly canEdit: boolean;
  readonly setField: (fields: Record<string, unknown>) => void;
}

/** Start, target/due, and broad timeframe resolution pickers for a draft node. */
export function PlanScheduleFields({
  node,
  canEdit,
  setField,
}: PlanNodeFieldGroupProps): JSX.Element {
  const date = dateField(node.kind);
  return (
    <>
      {node.kind === 'project' || node.kind === 'task' ? (
        <PlanFieldRow label="Start">
          <DatePicker
            value={node.fields.startDate ?? null}
            placeholder="Set start date"
            ariaLabel="Start date"
            disabled={!canEdit}
            triggerVariant="ghost"
            triggerClassName={FIELD_TRIGGER}
            onChange={(value) => {
              setField({ startDate: value });
            }}
          />
        </PlanFieldRow>
      ) : null}
      {node.kind === 'project' ? (
        <PlanFieldRow label="Start scale">
          <EnumPicker
            options={RESOLUTION_OPTIONS}
            value={node.fields.startDateResolution ?? null}
            placeholder="Exact day"
            clearLabel="Exact day"
            ariaLabel="Start date resolution"
            disabled={!canEdit}
            triggerVariant="ghost"
            triggerClassName={FIELD_TRIGGER}
            onChange={(value) => {
              setField({ startDateResolution: value });
            }}
          />
        </PlanFieldRow>
      ) : null}
      {date ? (
        <PlanFieldRow label={date.label}>
          <DatePicker
            value={node.fields[date.key] ?? null}
            placeholder={date.placeholder}
            ariaLabel={`${date.label} date`}
            disabled={!canEdit}
            triggerVariant="ghost"
            triggerClassName={FIELD_TRIGGER}
            onChange={(value) => {
              setField({ [date.key]: value });
            }}
          />
        </PlanFieldRow>
      ) : null}
      {node.kind === 'project' || node.kind === 'initiative' ? (
        <PlanFieldRow label="Target scale">
          <EnumPicker
            options={RESOLUTION_OPTIONS}
            value={node.fields.targetDateResolution ?? null}
            placeholder="Exact day"
            clearLabel="Exact day"
            ariaLabel="Target date resolution"
            disabled={!canEdit}
            triggerVariant="ghost"
            triggerClassName={FIELD_TRIGGER}
            onChange={(value) => {
              setField({ targetDateResolution: value });
            }}
          />
        </PlanFieldRow>
      ) : null}
    </>
  );
}

/** Update cadence (program/initiative) and point/minute estimates (task). */
export function PlanEffortFields({
  node,
  canEdit,
  setField,
}: PlanNodeFieldGroupProps): JSX.Element | null {
  if (node.kind === 'program' || node.kind === 'initiative') {
    return (
      <PlanFieldRow label="Cadence">
        <EnumPicker
          options={CADENCE_OPTIONS}
          value={node.fields.updateCadence ?? null}
          placeholder="Set cadence"
          clearLabel="No cadence"
          ariaLabel="Update cadence"
          disabled={!canEdit}
          triggerVariant="ghost"
          triggerClassName={FIELD_TRIGGER}
          onChange={(value) => {
            setField({ updateCadence: value });
          }}
        />
      </PlanFieldRow>
    );
  }
  if (node.kind !== 'task') return null;
  return (
    <>
      <CommitText
        id={`plan-estimate-${node.ref}`}
        label="Estimate (points)"
        value={node.fields.estimate != null ? String(node.fields.estimate) : ''}
        placeholder="0"
        disabled={!canEdit}
        onCommit={(raw) => {
          const trimmed = raw.trim();
          if (trimmed.length === 0) setField({ estimate: null });
          else if (/^\d+$/.test(trimmed)) setField({ estimate: Number(trimmed) });
        }}
      />
      <CommitText
        id={`plan-estimate-minutes-${node.ref}`}
        label="Estimate (minutes)"
        value={node.fields.estimateMinutes != null ? String(node.fields.estimateMinutes) : ''}
        placeholder="60"
        disabled={!canEdit}
        onCommit={(raw) => {
          const trimmed = raw.trim();
          if (trimmed.length === 0) setField({ estimateMinutes: null });
          else if (/^\d+$/.test(trimmed)) setField({ estimateMinutes: Number(trimmed) });
        }}
      />
    </>
  );
}
