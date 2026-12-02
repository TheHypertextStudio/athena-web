/**
 * `@docket/athena` — answer validation and application-owned field error messages.
 *
 * Builds runtime Zod validators from `./grammar` specs via {@link elicitationAnswerSchema} and
 * maps Zod parse issues to Docket-owned sentences via {@link elicitationFieldMessage} and
 * {@link parseElicitationAnswer}.
 */
import { z } from 'zod';

import type {
  ElicitationDateTimeControl,
  ElicitationDateTimePrecision,
  ElicitationField,
  ElicitationFileControl,
  ElicitationListControl,
  ElicitationNumberControl,
  ElicitationSelectControl,
  ElicitationSpec,
  ElicitationTextControl,
  ElicitationVariantControl,
} from './grammar';

/**
 * One rejected field of a submitted answer.
 *
 * @remarks
 * The sentence is deliberately NOT called `message`: the web workspace's error-source policy
 * forbids reading a `.message` property in production UI, precisely because that is how exception
 * and provider text leaks onto a screen. Naming it `text` keeps the field readable and keeps the
 * policy's signal meaningful — nothing here is ever an exception's own words.
 */
export interface ElicitationFieldError {
  /** Dotted path to the offending value; `''` for the answer as a whole. */
  readonly path: string;
  /** Docket's own sentence explaining what to change. Never library or provider text. */
  readonly text: string;
}

/** The outcome of validating a submitted answer against its declared spec. */
export type ElicitationParseResult =
  | { readonly ok: true; readonly value: unknown }
  | { readonly ok: false; readonly errors: readonly ElicitationFieldError[] };

/** A durable reference to a file supplied as an elicitation answer. */
export const ElicitationFileAnswer = z
  .object({
    /** The Docket attachment id the agent reads the bytes through. */
    attachmentId: z.string().min(1),
    /** The uploaded file's own name, for display. */
    fileName: z.string().min(1),
    /** MIME type as uploaded. */
    contentType: z.string().min(1),
    /** Size in bytes as stored. */
    byteSize: z.number().int().min(0),
  })
  .meta({
    id: 'ElicitationFileAnswer',
    description: 'A durable reference to a file supplied as an elicitation answer.',
  });
/** An {@link ElicitationFileAnswer} value. */
export type ElicitationFileAnswer = z.infer<typeof ElicitationFileAnswer>;

/** ISO-8601 calendar day, e.g. `2026-08-02`. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;
/** 24-hour clock time, e.g. `14:05` or `14:05:30`. */
const TIME_ONLY = /^\d{2}:\d{2}(:\d{2})?$/;

function datetimePattern(precision: ElicitationDateTimePrecision): RegExp {
  if (precision === 'date') return DATE_ONLY;
  if (precision === 'time') return TIME_ONLY;
  return /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}(:\d{2})?(\.\d+)?(Z|[+-]\d{2}:\d{2})?$/;
}

function textAnswerSchema(control: z.infer<typeof ElicitationTextControl>): z.ZodType {
  let schema = z.string();
  if (control.minLength !== null) schema = schema.min(control.minLength);
  if (control.maxLength !== null) schema = schema.max(control.maxLength);
  return schema;
}

function numberAnswerSchema(control: z.infer<typeof ElicitationNumberControl>): z.ZodType {
  let schema = control.integer ? z.number().int() : z.number();
  if (control.min !== null) schema = schema.min(control.min);
  if (control.max !== null) schema = schema.max(control.max);
  return schema;
}

function selectAnswerSchema(control: z.infer<typeof ElicitationSelectControl>): z.ZodType {
  const values = control.options.map((option) => option.value);
  const one = z.string().refine((value) => values.includes(value), { error: 'not_an_option' });
  return control.multiple ? z.array(one).min(1) : one;
}

function datetimeAnswerSchema(control: z.infer<typeof ElicitationDateTimeControl>): z.ZodType {
  const pattern = datetimePattern(control.precision);
  return z
    .string()
    .regex(pattern, { error: 'bad_datetime' })
    .refine((value) => control.min === null || value >= control.min, {
      error: 'datetime_too_early',
    })
    .refine((value) => control.max === null || value <= control.max, {
      error: 'datetime_too_late',
    });
}

function fileAnswerSchema(control: z.infer<typeof ElicitationFileControl>): z.ZodType {
  const one = ElicitationFileAnswer.refine(
    (file) => control.accept.length === 0 || control.accept.includes(file.contentType),
    { error: 'file_type_rejected' },
  ).refine((file) => file.byteSize <= control.maxBytes, { error: 'file_too_large' });
  return control.multiple ? z.array(one).min(1) : one;
}

function fieldShape(fields: readonly ElicitationField[]): Record<string, z.ZodType> {
  const shape: Record<string, z.ZodType> = {};
  for (const field of fields) {
    const inner = elicitationAnswerSchema(field.control);
    shape[field.key] = field.required ? inner : inner.nullable().optional();
  }
  return shape;
}

function listAnswerSchema(control: ElicitationListControl): z.ZodType {
  let schema = z.array(elicitationAnswerSchema(control.item));
  if (control.minItems !== null) schema = schema.min(control.minItems);
  if (control.maxItems !== null) schema = schema.max(control.maxItems);
  return schema;
}

function variantAnswerSchema(control: ElicitationVariantControl): z.ZodType {
  const arms: z.ZodType[] = control.variants.map((variant) =>
    z.object({
      [control.discriminator]: z.literal(variant.value),
      ...fieldShape(variant.fields),
    }),
  );
  const [first, second, ...rest] = arms;
  /* v8 ignore next -- @preserve declaration validation guarantees at least one arm */
  if (!first) return z.never();
  if (!second) return first;
  return z.union([first, second, ...rest]);
}

/**
 * Build the Zod validator for the answer one control accepts.
 *
 * @remarks
 * This is the single source of truth for what a valid answer is. The API validates submissions
 * with it, the schema-driven renderer reads the same spec to draw controls, and the agent receives
 * `parse`'s output — so "what the form allowed" and "what the server accepted" cannot drift.
 *
 * @param spec - The declared control.
 * @returns A Zod schema whose output is the typed answer.
 */
export function elicitationAnswerSchema(spec: ElicitationSpec): z.ZodType {
  switch (spec.kind) {
    case 'text':
      return textAnswerSchema(spec);
    case 'number':
      return numberAnswerSchema(spec);
    case 'confirm':
      return z.boolean();
    case 'select':
      return selectAnswerSchema(spec);
    case 'datetime':
      return datetimeAnswerSchema(spec);
    case 'file':
      return fileAnswerSchema(spec);
    case 'form':
      return z.object(fieldShape(spec.fields));
    case 'list':
      return listAnswerSchema(spec);
    case 'variant':
      return variantAnswerSchema(spec);
  }
}

const TAG_FIELD_MESSAGES = new Map<string, string>([
  ['not_an_option', 'Choose one of the options offered.'],
  ['bad_datetime', 'Enter a complete date and time.'],
  ['datetime_too_early', 'Pick a later date and time.'],
  ['datetime_too_late', 'Pick an earlier date and time.'],
  ['file_type_rejected', 'That file type is not accepted here.'],
  ['file_too_large', 'That file is larger than this request allows.'],
]);

const CODE_FIELD_MESSAGES = new Map<string, string>([
  ['invalid_type', 'This answer is the wrong kind of value.'],
  ['too_small', 'This answer is too short.'],
  ['too_big', 'This answer is too long.'],
  ['invalid_format', 'This answer is not in the expected format.'],
  ['invalid_value', 'Choose one of the options offered.'],
  ['unrecognized_keys', 'This answer includes something that was not asked for.'],
  ['invalid_union', 'This answer does not match any of the accepted shapes.'],
]);

const DEFAULT_FIELD_MESSAGE = 'This answer could not be accepted.';

/**
 * Docket's own sentence for one Zod issue.
 *
 * @remarks
 * Branching on the issue's stable `code` (and on the `error` tags this module attaches) rather
 * than surfacing Zod's English keeps validation copy application-owned, which is the repo's
 * error-copy rule. An unrecognised code gets a neutral sentence rather than the library's.
 *
 * @param issue - One Zod issue from a failed parse.
 * @returns A sentence to show under the offending field.
 */
export function elicitationFieldMessage(issue: z.core.$ZodIssue): string {
  const tag = typeof issue.message === 'string' ? issue.message : '';
  return (
    TAG_FIELD_MESSAGES.get(tag) ?? CODE_FIELD_MESSAGES.get(issue.code) ?? DEFAULT_FIELD_MESSAGE
  );
}

/**
 * Validate a submitted answer against its declared spec.
 *
 * @remarks
 * Never throws: a rejection is data, because the caller has to keep the elicitation open and
 * re-render the form with the person's typed values still in it.
 *
 * @param spec - The declared control the answer must satisfy.
 * @param raw - The submitted value, straight off the wire.
 * @returns The parsed typed value, or the per-field reasons it was refused.
 */
export function parseElicitationAnswer(
  spec: ElicitationSpec,
  raw: unknown,
): ElicitationParseResult {
  const result = elicitationAnswerSchema(spec).safeParse(raw);
  if (result.success) return { ok: true, value: result.data };
  const errors = result.error.issues.map((issue) => ({
    path: issue.path.map((segment) => String(segment)).join('.'),
    text: elicitationFieldMessage(issue),
  }));
  return { ok: false, errors };
}
