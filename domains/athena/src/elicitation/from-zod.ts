/**
 * `@docket/athena` — Zod-to-elicitation-spec converter.
 *
 * Walks a Zod v4 schema tree into an {@link ElicitationSpec} from `./grammar`, delegating
 * error reporting and label normalization to `./conversion-support`. Throws
 * {@link UnsupportedElicitationSchemaError} whenever a node has no renderable control.
 */
import type { z } from 'zod';

import { UnsupportedElicitationSchemaError, titleize } from './conversion-support';
import type {
  ElicitationControl,
  ElicitationField,
  ElicitationSpec,
  ElicitationVariant,
} from './grammar';

interface ZodInternalsDef {
  readonly def: Record<string, unknown>;
}

interface ZodInternals {
  readonly _zod: ZodInternalsDef;
}

interface ConvertedField {
  readonly control: ElicitationControl;
  readonly required: boolean;
}

type DefConverter = (def: Record<string, unknown>, path: string) => ElicitationControl;

const OPTIONAL_WRAPPERS = new Set(['optional', 'nullable', 'default', 'prefault', 'catch']);
const PRESERVING_WRAPPERS = new Set(['nonoptional', 'readonly']);

function defOf(schema: unknown): Record<string, unknown> {
  const internals = schema as ZodInternals;
  return internals._zod.def;
}

function checksOf(def: Record<string, unknown>): readonly Record<string, unknown>[] {
  const checks = def['checks'];
  if (!Array.isArray(checks)) return [];
  return checks.map((check) => defOf(check));
}

function numericCheck(
  def: Record<string, unknown>,
  name: 'greater_than' | 'less_than',
): number | null {
  for (const check of checksOf(def)) {
    if (check['check'] === name && typeof check['value'] === 'number') return check['value'];
  }
  return null;
}

function lengthCheck(
  def: Record<string, unknown>,
  name: 'min_length' | 'max_length',
  key: 'minimum' | 'maximum',
): number | null {
  for (const check of checksOf(def)) {
    const value = check[key];
    if (check['check'] === name && typeof value === 'number') return value;
  }
  return null;
}

function isInteger(def: Record<string, unknown>): boolean {
  // Zod records integer-ness in two different places depending on how it was declared.
  // `z.number().int()` appends a `number_format` check, but `z.int()` and `z.int32()` are their
  // own formats and carry it on the def with no check at all — so reading only the checks made
  // the idiomatic `z.int()` render as a float control and validate as one, letting an answer of
  // 2.5 through a schema that rejects it.
  const format = def['format'];
  if (typeof format === 'string' && format.includes('int')) return true;
  return checksOf(def).some(
    (check) =>
      check['check'] === 'number_format' &&
      typeof check['format'] === 'string' &&
      check['format'].includes('int'),
  );
}

function literalValue(def: Record<string, unknown>): string | null {
  const values: unknown = def['values'];
  if (!Array.isArray(values) || values.length !== 1) return null;
  const value: unknown = values[0];
  return typeof value === 'string' ? value : null;
}

function convertString(def: Record<string, unknown>): ElicitationControl {
  return {
    kind: 'text',
    multiline: false,
    minLength: lengthCheck(def, 'min_length', 'minimum'),
    maxLength: lengthCheck(def, 'max_length', 'maximum'),
    placeholder: null,
  };
}

function convertNumber(def: Record<string, unknown>, forceInteger: boolean): ElicitationControl {
  return {
    kind: 'number',
    integer: forceInteger || isInteger(def),
    min: numericCheck(def, 'greater_than'),
    max: numericCheck(def, 'less_than'),
  };
}

function convertBoolean(): ElicitationControl {
  return { kind: 'confirm', confirmLabel: 'Yes', declineLabel: 'No' };
}

function convertDate(): ElicitationControl {
  return {
    kind: 'datetime',
    precision: 'datetime',
    timeZone: 'UTC',
    min: null,
    max: null,
  };
}

function convertEnum(def: Record<string, unknown>, path: string): ElicitationControl {
  const entries = def['entries'];
  /* v8 ignore start -- defensive: Zod always populates `.entries` as an object for a real `enum` def */
  const values =
    entries && typeof entries === 'object'
      ? Object.values(entries as Record<string, unknown>).filter(
          (value): value is string => typeof value === 'string',
        )
      : [];
  /* v8 ignore stop */
  if (values.length === 0) throw new UnsupportedElicitationSchemaError('empty enum', path);
  return {
    kind: 'select',
    options: values.map((value) => ({ value, label: titleize(value), description: null })),
    multiple: false,
  };
}

function convertLiteral(def: Record<string, unknown>, path: string): ElicitationControl {
  const value = literalValue(def);
  if (value === null) throw new UnsupportedElicitationSchemaError('non-string literal', path);
  return {
    kind: 'select',
    options: [{ value, label: titleize(value), description: null }],
    multiple: false,
  };
}

function convertArray(def: Record<string, unknown>, path: string): ElicitationControl {
  const item = convert(def['element'], `${path}[]`);
  return {
    kind: 'list',
    item: item.control,
    minItems: lengthCheck(def, 'min_length', 'minimum'),
    maxItems: lengthCheck(def, 'max_length', 'maximum'),
  };
}

function fieldOf(key: string, schema: unknown, path: string): ElicitationField {
  const converted = convert(schema, path);
  return {
    key,
    label: titleize(key),
    description: null,
    required: converted.required,
    control: converted.control,
  };
}

function convertObject(def: Record<string, unknown>, path: string): ElicitationControl {
  /* v8 ignore next -- defensive: a real Zod `object` def always populates `shape` */
  const shape = (def['shape'] ?? {}) as Record<string, unknown>;
  const fields = Object.entries(shape).map(([key, value]) =>
    fieldOf(key, value, path ? `${path}.${key}` : key),
  );
  if (fields.length === 0) throw new UnsupportedElicitationSchemaError('empty object', path);
  return { kind: 'form', fields };
}

function convertUnionVariant(
  option: unknown,
  index: number,
  discriminator: string,
  path: string,
): ElicitationVariant {
  const optionDef = defOf(option);
  /* v8 ignore next -- defensive: each discriminatedUnion arm is a real Zod `object` def, which always populates `shape` */
  const shape = (optionDef['shape'] ?? {}) as Record<string, unknown>;
  const tag = literalValue(defOf(shape[discriminator]));
  if (tag === null) {
    throw new UnsupportedElicitationSchemaError(
      'union arm without a string discriminator',
      `${path}[${index}]`,
    );
  }
  return {
    value: tag,
    label: titleize(tag),
    fields: Object.entries(shape)
      .filter(([key]) => key !== discriminator)
      .map(([key, value]) => fieldOf(key, value, `${path}.${tag}.${key}`)),
  };
}

function convertUnion(def: Record<string, unknown>, path: string): ElicitationControl {
  const discriminator = def['discriminator'];
  /* v8 ignore next -- defensive: a real Zod `discriminatedUnion` def always populates `options` */
  const options = (def['options'] ?? []) as readonly unknown[];
  if (typeof discriminator !== 'string' || options.length === 0) {
    throw new UnsupportedElicitationSchemaError('non-discriminated union', path);
  }
  const variants = options.map((option, index) =>
    convertUnionVariant(option, index, discriminator, path),
  );
  return { kind: 'variant', discriminator, variants };
}

const CONTROL_CONVERTERS = new Map<string, DefConverter>([
  ['string', (def) => convertString(def)],
  ['number', (def) => convertNumber(def, false)],
  ['int', (def) => convertNumber(def, true)],
  ['boolean', () => convertBoolean()],
  ['date', () => convertDate()],
  ['enum', convertEnum],
  ['literal', convertLiteral],
  ['array', convertArray],
  ['object', convertObject],
  ['union', convertUnion],
]);

function convert(schema: unknown, path: string): ConvertedField {
  const def = defOf(schema);
  const type = String(def['type']);
  if (OPTIONAL_WRAPPERS.has(type)) {
    const inner = convert(def['innerType'], path);
    return { control: inner.control, required: false };
  }
  if (PRESERVING_WRAPPERS.has(type)) {
    return convert(def['innerType'], path);
  }
  if (type === 'pipe') {
    /* v8 ignore next -- defensive: a real Zod `pipe` def always populates `out`; `in` is an unreachable fallback */
    return convert(def['out'] ?? def['in'], path);
  }
  const converter = CONTROL_CONVERTERS.get(type);
  if (!converter) throw new UnsupportedElicitationSchemaError(type, path);
  return { control: converter(def, path), required: true };
}

/**
 * Convert any supported Zod schema into an elicitation spec.
 *
 * @remarks
 * Objects become forms, discriminated unions become variant pickers, arrays become lists, enums
 * and single string literals become selects, and `optional`/`nullable`/`default` mark the field
 * not-required and unwrap. `refine`/`superRefine` are transparent so a refined object still
 * converts and keeps its refinement when parsed against the original schema.
 *
 * @param schema - Any Zod schema describing the answer.
 * @returns The spec that renders and validates it.
 * @throws {UnsupportedElicitationSchemaError} When the schema contains an unrenderable construct.
 */
export function elicitationFromZod(schema: z.ZodType): ElicitationSpec {
  return convert(schema, '').control;
}
