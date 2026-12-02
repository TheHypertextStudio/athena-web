'use client';

/**
 * Range and scalar operand editors for non-choice filter predicates.
 */
import { ControlGroup, Input, Select, Stack } from '@docket/ui/primitives';
import type { ViewTarget } from '@docket/work/view-contract';
import type { ReactElement } from 'react';

import type { WorkViewFilterFieldMetadata } from '../view-state';

import { inputOperand, inputValue } from './operand-values';
import { TemporalOperandEditor } from './temporal-operand-editor';

/** Props for {@link RangeOperandEditor} and {@link ScalarOperandEditor}. */
export interface PredicateOperandFieldProps<TTarget extends ViewTarget> {
  readonly field: WorkViewFilterFieldMetadata<TTarget>;
  readonly operand: unknown;
  readonly timezone: string;
  readonly onOperandChange: (operand: unknown) => void;
}

/** Edit a two-endpoint `between` range operand for temporal or numeric fields. */
export function RangeOperandEditor<TTarget extends ViewTarget>({
  field,
  operand,
  timezone,
  onOperandChange,
}: PredicateOperandFieldProps<TTarget>): ReactElement {
  const rangeValues: readonly unknown[] = Array.isArray(operand)
    ? operand.map((value: unknown) => value)
    : [];

  if (field.kind === 'date' || field.kind === 'datetime') {
    return (
      <Stack gap={1}>
        <TemporalOperandEditor
          key={`minimum-${String(field.key)}`}
          fieldKind={field.kind}
          label={`Minimum ${field.label}`}
          modeLabel={`Minimum ${field.label} value type`}
          operand={rangeValues[0]}
          timezone={timezone}
          onChange={(minimum) => {
            onOperandChange([minimum, rangeValues[1]]);
          }}
        />
        <TemporalOperandEditor
          key={`maximum-${String(field.key)}`}
          fieldKind={field.kind}
          label={`Maximum ${field.label}`}
          modeLabel={`Maximum ${field.label} value type`}
          operand={rangeValues[1]}
          timezone={timezone}
          onChange={(maximum) => {
            onOperandChange([rangeValues[0], maximum]);
          }}
        />
      </Stack>
    );
  }

  return (
    <ControlGroup controlSize="sm">
      <Input
        variant="filled"
        aria-label={`Minimum ${field.label}`}
        type="number"
        value={inputValue(rangeValues[0])}
        onChange={(event) => {
          onOperandChange([inputOperand(field.kind, event.target.value, timezone), rangeValues[1]]);
        }}
      />
      <Input
        variant="filled"
        aria-label={`Maximum ${field.label}`}
        type="number"
        value={inputValue(rangeValues[1])}
        onChange={(event) => {
          onOperandChange([rangeValues[0], inputOperand(field.kind, event.target.value, timezone)]);
        }}
      />
    </ControlGroup>
  );
}

/** Edit a single boolean, temporal, numeric, or text operand. */
export function ScalarOperandEditor<TTarget extends ViewTarget>({
  field,
  operand,
  timezone,
  onOperandChange,
}: PredicateOperandFieldProps<TTarget>): ReactElement {
  if (field.kind === 'boolean') {
    return (
      <Select
        aria-label="Filter value"
        value={operand === false ? 'false' : 'true'}
        onChange={(event) => {
          onOperandChange(event.target.value === 'true');
        }}
      >
        <option value="true">True</option>
        <option value="false">False</option>
      </Select>
    );
  }

  if (field.kind === 'date' || field.kind === 'datetime') {
    return (
      <TemporalOperandEditor
        key={String(field.key)}
        fieldKind={field.kind}
        label="Filter value"
        modeLabel="Date value type"
        operand={operand}
        timezone={timezone}
        onChange={onOperandChange}
      />
    );
  }

  return (
    <Input
      variant="filled"
      aria-label="Filter value"
      type={field.kind === 'number' ? 'number' : 'text'}
      value={inputValue(operand)}
      onChange={(event) => {
        onOperandChange(inputOperand(field.kind, event.target.value, timezone));
      }}
    />
  );
}
