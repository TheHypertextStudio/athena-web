'use client';

/**
 * Date and datetime operand editor supporting exact, named-preset, and relative-offset modes.
 */
import { ControlGroup, Input, Select } from '@docket/ui/primitives';
import { type ReactElement, useRef } from 'react';

import { operatorLabel } from '../filter-editor-labels';

import { DATE_PRESETS, RELATIVE_UNITS } from './contracts';
import {
  inputOperand,
  inputValue,
  taggedInput,
  taggedNumber,
  taggedString,
  temporalOperandKind,
} from './operand-values';

/** Props for {@link TemporalOperandEditor}. */
export interface TemporalOperandEditorProps {
  readonly fieldKind: 'date' | 'datetime';
  readonly label: string;
  readonly modeLabel: string;
  readonly operand: unknown;
  readonly timezone: string;
  readonly onChange: (operand: unknown) => void;
}

interface PresetOperandSelectProps {
  readonly operand: unknown;
  readonly onChange: (operand: unknown) => void;
}

interface RelativeOperandFieldsProps {
  readonly operand: unknown;
  readonly onCommit: (operand: unknown) => void;
}

function PresetOperandSelect({ operand, onChange }: PresetOperandSelectProps): ReactElement {
  return (
    <Select
      aria-label="Date preset"
      value={taggedString(operand, 'value', 'today')}
      onChange={(event) => {
        onChange({ kind: 'preset', value: event.target.value });
      }}
    >
      {DATE_PRESETS.map((preset) => (
        <option key={preset} value={preset}>
          {operatorLabel(preset)}
        </option>
      ))}
    </Select>
  );
}

function RelativeOperandFields({ operand, onCommit }: RelativeOperandFieldsProps): ReactElement {
  const anchor = taggedString(operand, 'anchor', 'today');
  const unit = taggedString(operand, 'unit', 'day');
  const offset = taggedNumber(operand, 'offset', 0);

  return (
    <>
      <Select
        aria-label="Relative anchor"
        value={anchor}
        onChange={(event) => {
          onCommit({ kind: 'relative', anchor: event.target.value, unit, offset });
        }}
      >
        <option value="today">Today</option>
        <option value="now">Now</option>
      </Select>
      <Select
        aria-label="Relative unit"
        value={unit}
        onChange={(event) => {
          onCommit({ kind: 'relative', anchor, unit: event.target.value, offset });
        }}
      >
        {RELATIVE_UNITS.map((unitOption) => (
          <option key={unitOption} value={unitOption}>
            {operatorLabel(unitOption)}
          </option>
        ))}
      </Select>
      <Input
        variant="filled"
        type="text"
        inputMode="numeric"
        aria-label="Relative offset"
        value={taggedInput(operand, 'offset', '0')}
        onChange={(event) => {
          const rawOffset = event.target.value;
          const parsedOffset = Number(rawOffset);
          onCommit({
            kind: 'relative',
            anchor,
            unit,
            offset:
              rawOffset.trim() !== '' && Number.isInteger(parsedOffset) ? parsedOffset : rawOffset,
          });
        }}
      />
    </>
  );
}

/** Edit a single date or datetime operand as an exact timestamp, named preset, or relative offset. */
export function TemporalOperandEditor({
  fieldKind,
  label,
  modeLabel,
  operand,
  timezone,
  onChange,
}: TemporalOperandEditorProps): ReactElement {
  const mode = temporalOperandKind(operand);
  // Retain the last relative offset configuration so switching modes and back preserves user input.
  const relativeOperand = useRef<unknown>(
    mode === 'relative' ? operand : { kind: 'relative', anchor: 'today', unit: 'day', offset: 0 },
  );

  function handleModeChange(nextMode: string): void {
    if (nextMode === 'preset') {
      onChange({ kind: 'preset', value: 'today' });
      return;
    }
    if (nextMode === 'relative') {
      onChange(relativeOperand.current);
      return;
    }
    onChange(undefined);
  }

  function commitRelative(next: unknown): void {
    relativeOperand.current = next;
    onChange(next);
  }

  return (
    <ControlGroup controlSize="sm">
      <Select
        aria-label={modeLabel}
        value={mode}
        onChange={(event) => {
          handleModeChange(event.target.value);
        }}
      >
        <option value="absolute">Exact date and time</option>
        <option value="preset">Named range</option>
        <option value="relative">Relative offset</option>
      </Select>
      {mode === 'preset' ? <PresetOperandSelect operand={operand} onChange={onChange} /> : null}
      {mode === 'relative' ? (
        <RelativeOperandFields operand={operand} onCommit={commitRelative} />
      ) : null}
      {mode === 'absolute' ? (
        <Input
          variant="filled"
          aria-label={label}
          type={fieldKind === 'datetime' ? 'datetime-local' : 'date'}
          value={inputValue(operand, fieldKind, timezone)}
          onChange={(event) => {
            onChange(inputOperand(fieldKind, event.target.value, timezone));
          }}
        />
      ) : null}
    </ControlGroup>
  );
}
