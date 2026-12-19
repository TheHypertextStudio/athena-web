/**
 * `@docket/athena` — closed, recursive control grammar for elicitation declarations.
 *
 * Owns the control kinds, per-control Zod schemas, recursive TypeScript types, and
 * {@link ElicitationControlSchema} / {@link ElicitationSpecSchema}. Sibling modules
 * (`request`, `answer`, `from-zod`, `from-mcp`) depend on this module as their leaf contract.
 */
import { z } from 'zod';

/**
 * Every control kind an elicitation can be built from.
 *
 * @remarks
 * The first six are the response types the product promises (text, confirmation, selection,
 * date/time, file upload, structured form). `number`, `list` and `variant` exist because a Zod
 * schema can contain them and the promise is that anything expressible in Zod is askable; they
 * are never the *headline* of an elicitation on their own, but they are legal field controls.
 */
export const ELICITATION_CONTROL_KINDS = [
  'text',
  'confirm',
  'select',
  'datetime',
  'file',
  'form',
  'number',
  'list',
  'variant',
] as const;

/** One control kind from {@link ELICITATION_CONTROL_KINDS}. */
export type ElicitationControlKind = (typeof ELICITATION_CONTROL_KINDS)[number];

/** The six response types an elicitation may lead with, in the author's own vocabulary. */
export const ELICITATION_RESPONSE_KINDS = [
  'text',
  'confirm',
  'select',
  'datetime',
  'file',
  'form',
] as const;

/** A headline response type from {@link ELICITATION_RESPONSE_KINDS}. */
export type ElicitationResponseKind = (typeof ELICITATION_RESPONSE_KINDS)[number];

/** How precise a `datetime` control is, and therefore what the answer string means. */
export const ElicitationDateTimePrecision = z.enum(['date', 'time', 'datetime']);
/** A {@link ElicitationDateTimePrecision} value. */
export type ElicitationDateTimePrecision = z.infer<typeof ElicitationDateTimePrecision>;

/** One choice offered by a `select` control or one arm of a `variant`. */
export const ElicitationOption = z
  .object({
    /** The value returned to the agent when this option is chosen. */
    value: z.string().min(1),
    /** The label a person reads. */
    label: z.string().min(1),
    /** Optional one-line clarification shown under the label. */
    description: z.string().nullable().default(null),
  })
  .meta({ id: 'ElicitationOption', description: 'One predefined option in an elicitation.' });
/** An {@link ElicitationOption} value. */
export type ElicitationOption = z.infer<typeof ElicitationOption>;

/** A `text` control: one free-text answer, optionally constrained in length. */
export const ElicitationTextControl = z.object({
  kind: z.literal('text'),
  /** Render a multi-line textarea rather than a single-line input. */
  multiline: z.boolean().default(false),
  minLength: z.number().int().min(0).nullable().default(null),
  maxLength: z.number().int().min(1).nullable().default(null),
  placeholder: z.string().nullable().default(null),
});

/** A `number` control: one numeric answer with optional bounds and integrality. */
export const ElicitationNumberControl = z.object({
  kind: z.literal('number'),
  integer: z.boolean().default(false),
  min: z.number().nullable().default(null),
  max: z.number().nullable().default(null),
});

/** A `confirm` control: a yes/no decision whose labels name both outcomes. */
export const ElicitationConfirmControl = z.object({
  kind: z.literal('confirm'),
  /** Label of the affirmative control; answering with it returns `true`. */
  confirmLabel: z.string().min(1).default('Confirm'),
  /** Label of the negative control; answering with it returns `false`. */
  declineLabel: z.string().min(1).default('Decline'),
});

/** A `select` control: one or more choices from a closed set. */
export const ElicitationSelectControl = z.object({
  kind: z.literal('select'),
  options: z.array(ElicitationOption).min(1),
  /** Allow more than one option; the answer is then an array of values. */
  multiple: z.boolean().default(false),
});

/** A `datetime` control: an instant, a calendar day, or a time of day. */
export const ElicitationDateTimeControl = z.object({
  kind: z.literal('datetime'),
  precision: ElicitationDateTimePrecision.default('datetime'),
  /**
   * The IANA zone the answer is interpreted in.
   *
   * @remarks
   * Carried on the control rather than assumed at read time so "3pm" means the same instant to
   * the person answering and to the agent acting, even when they are configured differently.
   */
  timeZone: z.string().min(1).default('UTC'),
  /** Inclusive earliest acceptable value, in the same lexical form as the answer. */
  min: z.string().nullable().default(null),
  /** Inclusive latest acceptable value, in the same lexical form as the answer. */
  max: z.string().nullable().default(null),
});

/** A `file` control: one or more uploaded files, answered as durable attachment references. */
export const ElicitationFileControl = z.object({
  kind: z.literal('file'),
  /** Accepted MIME types; empty means anything. */
  accept: z.array(z.string().min(1)).default([]),
  /** Per-file ceiling in bytes. */
  maxBytes: z
    .number()
    .int()
    .min(1)
    .default(25 * 1024 * 1024),
  multiple: z.boolean().default(false),
});

/** One named field inside a `form` or `variant` control. */
export interface ElicitationField {
  /** The object key this field's value lands on. */
  readonly key: string;
  /** The label a person reads. */
  readonly label: string;
  /** Optional supporting sentence. */
  readonly description: string | null;
  /** When false the field may be omitted and its value is `null`. */
  readonly required: boolean;
  /** The control rendered for this field. */
  readonly control: ElicitationControl;
}

/** A `form` control: several labeled fields answered as one object. */
export interface ElicitationFormControl {
  readonly kind: 'form';
  readonly fields: readonly ElicitationField[];
}

/** A `list` control: zero or more values of one shape, answered as an array. */
export interface ElicitationListControl {
  readonly kind: 'list';
  readonly item: ElicitationControl;
  readonly minItems: number | null;
  readonly maxItems: number | null;
}

/** One arm of a {@link ElicitationVariantControl}. */
export interface ElicitationVariant {
  /** The discriminator value this arm is selected by. */
  readonly value: string;
  /** The label a person reads in the arm picker. */
  readonly label: string;
  /** The fields that appear once this arm is selected. */
  readonly fields: readonly ElicitationField[];
}

/** A `variant` control: pick an arm, then fill that arm's fields (a discriminated union). */
export interface ElicitationVariantControl {
  readonly kind: 'variant';
  /** The object key carrying the chosen arm's value. */
  readonly discriminator: string;
  readonly variants: readonly ElicitationVariant[];
}

/** Any control an elicitation can be built from. */
export type ElicitationControl =
  | z.infer<typeof ElicitationTextControl>
  | z.infer<typeof ElicitationNumberControl>
  | z.infer<typeof ElicitationConfirmControl>
  | z.infer<typeof ElicitationSelectControl>
  | z.infer<typeof ElicitationDateTimeControl>
  | z.infer<typeof ElicitationFileControl>
  | ElicitationFormControl
  | ElicitationListControl
  | ElicitationVariantControl;

/**
 * The declared answer shape of one elicitation.
 *
 * @remarks
 * Structurally identical to {@link ElicitationControl}; the alias exists because the top-level
 * control is the thing the card is *about*, and reading `spec.kind === 'confirm'` at a call site
 * says more than reading `control.kind === 'confirm'`.
 */
export type ElicitationSpec = ElicitationControl;

// Mutual recursion between fields and controls stays inside z.lazy thunks so schema
// construction does not evaluate self-references eagerly at module load. Both carry an id so the
// cycle refers to a named definition: without one Zod names it `__schema0`, and every recursive
// schema in the API document then claims that same component name.
const elicitationFieldSchema: z.ZodType<ElicitationField> = z
  .lazy(() =>
    z.object({
      key: z.string().min(1),
      label: z.string().min(1),
      description: z.string().nullable().default(null),
      required: z.boolean().default(true),
      control: ElicitationControlSchema,
    }),
  )
  .meta({ id: 'ElicitationField', description: 'One field of an elicitation form.' });

/**
 * The runtime validator for {@link ElicitationControl}.
 *
 * @remarks
 * Recursive via `z.lazy`, so a form field may itself be a form, a list, or a variant. This
 * validates the *declaration*; `elicitationAnswerSchema` builds the validator for the
 * answer that declaration describes.
 */
export const ElicitationControlSchema: z.ZodType<ElicitationControl> = z
  .lazy(() =>
    z.discriminatedUnion('kind', [
      ElicitationTextControl,
      ElicitationNumberControl,
      ElicitationConfirmControl,
      ElicitationSelectControl,
      ElicitationDateTimeControl,
      ElicitationFileControl,
      z.object({ kind: z.literal('form'), fields: z.array(elicitationFieldSchema).min(1) }),
      z.object({
        kind: z.literal('list'),
        item: ElicitationControlSchema,
        minItems: z.number().int().min(0).nullable().default(null),
        maxItems: z.number().int().min(1).nullable().default(null),
      }),
      z.object({
        kind: z.literal('variant'),
        discriminator: z.string().min(1),
        variants: z
          .array(
            z.object({
              value: z.string().min(1),
              label: z.string().min(1),
              fields: z.array(elicitationFieldSchema),
            }),
          )
          .min(1),
      }),
    ]),
  )
  .meta({ id: 'ElicitationControl', description: 'The answer shape an elicitation asks for.' });

/** The declared answer shape of one elicitation; see {@link ElicitationSpec}. */
export const ElicitationSpecSchema: z.ZodType<ElicitationSpec> = ElicitationControlSchema;
