/**
 * `@docket/athena` — MCP `elicitation/create` schema and result interop.
 *
 * Converts MCP JSON-Schema `requestedSchema` payloads into {@link ElicitationSpec} forms via
 * {@link elicitationFromMcpRequestedSchema} and formats settled answers into {@link McpElicitResult}
 * via {@link toMcpElicitResult}. Depends on `./grammar` and `./conversion-support`.
 */
import { z } from 'zod';

import { UnsupportedElicitationSchemaError, titleize } from './conversion-support';
import type { ElicitationControl, ElicitationField, ElicitationSpec } from './grammar';

/**
 * The three responses the MCP elicitation spec defines for `elicitation/create`.
 *
 * @remarks
 * `accept` carries content, `decline` is an explicit "no" from the person, `cancel` is a dismissal
 * that answers nothing. They are distinct on purpose: a server must be able to tell "the user said
 * no" from "the user closed the dialog".
 */
export const McpElicitAction = z.enum(['accept', 'decline', 'cancel']);
/** An {@link McpElicitAction} value. */
export type McpElicitAction = z.infer<typeof McpElicitAction>;

/** A spec-conformant `elicitation/create` result. */
export interface McpElicitResult {
  readonly action: McpElicitAction;
  readonly content?: Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object' ? (value as Record<string, unknown>) : {};
}

function mcpNumberControl(property: Record<string, unknown>, integer: boolean): ElicitationControl {
  return {
    kind: 'number',
    integer,
    min: typeof property['minimum'] === 'number' ? property['minimum'] : null,
    max: typeof property['maximum'] === 'number' ? property['maximum'] : null,
  };
}

function mcpSelectControl(
  values: readonly string[],
  property: Record<string, unknown>,
): ElicitationControl {
  const names = Array.isArray(property['enumNames']) ? property['enumNames'] : [];
  return {
    kind: 'select',
    options: values.map((value, index) => ({
      value,
      label: typeof names[index] === 'string' ? names[index] : titleize(value),
      description: null,
    })),
    multiple: false,
  };
}

function mcpStringControl(property: Record<string, unknown>): ElicitationControl {
  const rawEnum = property['enum'];
  const values = Array.isArray(rawEnum)
    ? rawEnum.filter((value): value is string => typeof value === 'string')
    : [];
  if (values.length > 0) return mcpSelectControl(values, property);

  const format = typeof property['format'] === 'string' ? property['format'] : '';
  if (format === 'date' || format === 'date-time') {
    return {
      kind: 'datetime',
      precision: format === 'date' ? 'date' : 'datetime',
      timeZone: 'UTC',
      min: null,
      max: null,
    };
  }
  return {
    kind: 'text',
    multiline: false,
    minLength: typeof property['minLength'] === 'number' ? property['minLength'] : null,
    maxLength: typeof property['maxLength'] === 'number' ? property['maxLength'] : null,
    placeholder: null,
  };
}

function mcpPropertyControl(property: Record<string, unknown>, path: string): ElicitationControl {
  const type = typeof property['type'] === 'string' ? property['type'] : '';
  if (type === 'boolean') {
    return { kind: 'confirm', confirmLabel: 'Yes', declineLabel: 'No' };
  }
  if (type === 'number' || type === 'integer') {
    return mcpNumberControl(property, type === 'integer');
  }
  if (type === 'string') {
    return mcpStringControl(property);
  }
  throw new UnsupportedElicitationSchemaError(type || 'unknown', path);
}

function mcpField(key: string, raw: unknown, required: Set<string>): ElicitationField {
  const property = asRecord(raw);
  const description = typeof property['description'] === 'string' ? property['description'] : null;
  return {
    key,
    label: typeof property['title'] === 'string' ? property['title'] : titleize(key),
    description,
    required: required.has(key),
    control: mcpPropertyControl(property, key),
  };
}

/**
 * Convert an MCP `requestedSchema` into an elicitation spec.
 *
 * @remarks
 * The MCP spec restricts elicitation to a flat object of primitives — string (with optional
 * `enum`/`enumNames`, `format`, `minLength`/`maxLength`), number/integer (`minimum`/`maximum`),
 * and boolean — which is a strict subset of this grammar, so a spec-shaped request always lands on
 * a `form`. `required` on the JSON Schema drives each field's `required`, and `title`/`description`
 * become the field's own copy so the third-party server's words reach the person unchanged.
 *
 * @param schema - The `requestedSchema` object from an `elicitation/create` request.
 * @returns The spec Athena renders the request with.
 * @throws {UnsupportedElicitationSchemaError} When a property declares a type with no control.
 */
export function elicitationFromMcpRequestedSchema(schema: unknown): ElicitationSpec {
  const root = asRecord(schema);
  const properties = asRecord(root['properties']);
  const required = Array.isArray(root['required'])
    ? new Set(root['required'].map((value) => String(value)))
    : new Set<string>();
  const entries = Object.entries(properties);
  if (entries.length === 0) throw new UnsupportedElicitationSchemaError('empty object', '');
  const fields = entries.map(([key, raw]) => mcpField(key, raw, required));
  return { kind: 'form', fields };
}

/**
 * Build the spec-conformant result for one settled MCP elicitation.
 *
 * @param action - Which of the three spec responses this is.
 * @param value - The accepted answer; ignored unless `action` is `accept`.
 * @returns The `elicitation/create` result to send back to the requesting server.
 */
export function toMcpElicitResult(action: McpElicitAction, value: unknown): McpElicitResult {
  if (action !== 'accept') return { action };
  const content =
    value && typeof value === 'object' && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : { value };
  return { action, content };
}
