/**
 * Pure serialization, inspection, and selection helpers for filter predicate operands.
 */
import { fromLocalInputValue, toLocalInputValue } from '@/components/calendar/datetime-input';

import type { TemporalMode } from './contracts';

/** Convert a raw input string into the canonical filter operand for a field kind. */
export function inputOperand(kind: string, raw: string, timezone: string): unknown {
  if (raw === '') return undefined;
  if (kind === 'number') return Number(raw);
  if (kind === 'date') return { kind: 'absolute', value: raw };
  if (kind === 'datetime') {
    const instant = fromLocalInputValue(raw, timezone);
    return instant ? { kind: 'absolute', value: instant } : undefined;
  }
  return raw;
}

/** Format an operand into a controlled text/date/number input string. */
export function inputValue(operand: unknown, kind?: string, timezone?: string): string {
  if (typeof operand === 'string' || typeof operand === 'number') return String(operand);
  if (typeof operand === 'object' && operand !== null && 'value' in operand) {
    const value = operand.value;
    if (typeof value !== 'string') return '';
    return kind === 'datetime' && timezone ? toLocalInputValue(value, timezone) : value;
  }
  return '';
}

/** Resolve the temporal editor mode represented by a date/datetime operand. */
export function temporalOperandKind(operand: unknown): TemporalMode {
  if (typeof operand !== 'object' || operand === null || !('kind' in operand)) return 'absolute';
  return operand.kind === 'preset' || operand.kind === 'relative' ? operand.kind : 'absolute';
}

/** Narrow an unknown value to a non-null object owning the given property key. */
export function hasProperty(value: unknown, key: string): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && Object.hasOwn(value, key);
}

/** Read a string field from a tagged operand object, returning `fallback` if absent. */
export function taggedString(operand: unknown, key: string, fallback: string): string {
  if (!hasProperty(operand, key)) return fallback;
  const value = operand[key];
  return typeof value === 'string' ? value : fallback;
}

/** Read a numeric field from a tagged operand object, returning `fallback` if absent. */
export function taggedNumber(operand: unknown, key: string, fallback: number): number {
  if (!hasProperty(operand, key)) return fallback;
  const value = operand[key];
  return typeof value === 'number' ? value : fallback;
}

/** Read a string or numeric field from a tagged operand as an input string. */
export function taggedInput(operand: unknown, key: string, fallback: string): string {
  if (!hasProperty(operand, key)) return fallback;
  const value = operand[key];
  return typeof value === 'string' || typeof value === 'number' ? String(value) : fallback;
}

/** Normalize a scalar or array operand into an array of selected values. */
export function operandValues(operand: unknown): readonly unknown[] {
  if (Array.isArray(operand)) return operand.map((value: unknown) => value);
  return operand === undefined ? [] : [operand];
}

/** Return true when `value` matches any entry in `operand` by canonical JSON equality. */
export function selectedOperand(operand: unknown, value: unknown): boolean {
  const values = operandValues(operand);
  const key = JSON.stringify(value);
  return values.some((current) => JSON.stringify(current) === key);
}

/** Toggle `value` inside a single-select or multi-select choice operand. */
export function toggleOperandSelection(
  operand: unknown,
  value: unknown,
  checked: boolean,
  multiple: boolean,
): unknown {
  const current = operandValues(operand);
  const key = JSON.stringify(value);
  let next: readonly unknown[];
  if (checked) {
    next = multiple ? [...current, value] : [value];
  } else {
    next = current.filter((item) => JSON.stringify(item) !== key);
  }
  return multiple ? next : next[0];
}

/** Strict-equality helper that compares heterogeneous field keys without narrowing errors. */
export function sameKey(left: unknown, right: unknown): boolean {
  return left === right;
}

/** Coerce a possibly null/typed field key into a `<Select>` string value. */
export function controlValue(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/** Return the first element of `values`, or `null` when empty. */
export function firstValue<T>(values: readonly T[]): T | null {
  return values.length === 0 ? null : (values[0] ?? null);
}
