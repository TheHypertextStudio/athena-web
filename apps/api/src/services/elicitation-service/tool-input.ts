/**
 * `@docket/api` — normalize flat `ask_user` tool inputs into typed {@link ElicitationRequest} specs.
 *
 * @remarks
 * The model writes a flat, JSON-Schema-describable object because it cannot be handed a recursive
 * Zod grammar in a tool definition. This module maps that flat shape onto {@link ElicitationSpec},
 * defaulting unspecified timeout policies to `ambiguous` and unrecognized response types to text.
 */
import {
  ElicitationRequestSchema,
  type ElicitationField,
  type ElicitationRequest,
  type ElicitationSpec,
} from '@docket/athena/elicitation';

/** One normalized select option extracted from raw tool input. */
interface NormalizedToolOption {
  readonly value: string;
  readonly label: string;
  readonly description: string | null;
}

/** Return a trimmed non-empty string, or `fallback` when the value is absent or blank. */
function stringOr(value: unknown, fallback: string): string {
  return typeof value === 'string' && value.trim().length > 0 ? value.trim() : fallback;
}

/** Read the model's option list, dropping anything without a usable value. */
function toolOptions(value: unknown): NormalizedToolOption[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (typeof entry === 'string') return [{ value: entry, label: entry, description: null }];
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as Record<string, unknown>;
    const optionValue = typeof record['value'] === 'string' ? record['value'] : null;
    if (!optionValue) return [];
    return [
      {
        value: optionValue,
        label: stringOr(record['label'], optionValue),
        description: typeof record['description'] === 'string' ? record['description'] : null,
      },
    ];
  });
}

/** Read the model's form field list; each field becomes one labeled control. */
function toolFields(value: unknown): ElicitationField[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((entry) => {
    if (!entry || typeof entry !== 'object') return [];
    const record = entry as Record<string, unknown>;
    const key = typeof record['key'] === 'string' ? record['key'] : null;
    if (!key) return [];
    return [
      {
        key,
        label: stringOr(record['label'], key),
        description: typeof record['description'] === 'string' ? record['description'] : null,
        required: record['required'] !== false,
        control: specFromToolInput({ ...record, responseType: record['type'] ?? 'text' }),
      },
    ];
  });
}

/** Build a `confirm` control spec from raw tool properties. */
function confirmSpecFromRaw(raw: Record<string, unknown>): ElicitationSpec {
  return {
    kind: 'confirm',
    confirmLabel: stringOr(raw['confirmLabel'], 'Yes, do it'),
    declineLabel: stringOr(raw['declineLabel'], 'No, stop'),
  };
}

/** Build a `select` control spec when at least one valid option is present. */
function selectSpecFromRaw(raw: Record<string, unknown>): ElicitationSpec | null {
  const options = toolOptions(raw['options']);
  if (options.length === 0) return null;
  return { kind: 'select', options, multiple: raw['multiple'] === true };
}

/** Build a `datetime` control spec from raw tool properties. */
function datetimeSpecFromRaw(raw: Record<string, unknown>): ElicitationSpec {
  const precision =
    raw['precision'] === 'date' || raw['precision'] === 'time' ? raw['precision'] : 'datetime';
  return {
    kind: 'datetime',
    precision,
    timeZone: stringOr(raw['timeZone'], 'UTC'),
    min: typeof raw['min'] === 'string' ? raw['min'] : null,
    max: typeof raw['max'] === 'string' ? raw['max'] : null,
  };
}

/** Build a `file` control spec from raw tool properties. */
function fileSpecFromRaw(raw: Record<string, unknown>): ElicitationSpec {
  const accept = Array.isArray(raw['accept'])
    ? raw['accept'].filter((entry): entry is string => typeof entry === 'string')
    : [];
  return { kind: 'file', accept, maxBytes: 25 * 1024 * 1024, multiple: raw['multiple'] === true };
}

/** Build a `form` control spec when at least one valid field is present. */
function formSpecFromRaw(raw: Record<string, unknown>): ElicitationSpec | null {
  const fields = toolFields(raw['fields']);
  if (fields.length === 0) return null;
  return { kind: 'form', fields };
}

/** Build a fallback `text` control spec from raw tool properties. */
function textSpecFromRaw(raw: Record<string, unknown>): ElicitationSpec {
  return {
    kind: 'text',
    multiline: raw['multiline'] === true,
    minLength: null,
    maxLength: null,
    placeholder: typeof raw['placeholder'] === 'string' ? raw['placeholder'] : null,
  };
}

/** Map the model's flat `responseType` and hints onto a typed control spec. */
function specFromToolInput(raw: Record<string, unknown>): ElicitationSpec {
  const responseType = typeof raw['responseType'] === 'string' ? raw['responseType'] : 'text';
  switch (responseType) {
    case 'confirm':
      return confirmSpecFromRaw(raw);
    case 'select':
      return selectSpecFromRaw(raw) ?? textSpecFromRaw(raw);
    case 'datetime':
      return datetimeSpecFromRaw(raw);
    case 'file':
      return fileSpecFromRaw(raw);
    case 'form':
      return formSpecFromRaw(raw) ?? textSpecFromRaw(raw);
    default:
      return textSpecFromRaw(raw);
  }
}

/**
 * Build a typed request out of one `ask_user` tool input.
 *
 * @remarks
 * Anything the model leaves out gets the safe default, not the convenient one: an unspecified
 * timeout policy becomes `ambiguous`, which parks rather than guesses, and an unrecognized
 * `responseType` degrades to a text question rather than producing an unanswerable card.
 *
 * @param input - The raw tool input from the model.
 * @returns The request to raise, always valid against `ElicitationRequestSchema`.
 */
export function elicitationRequestFromToolInput(input: unknown): ElicitationRequest {
  const raw = input && typeof input === 'object' ? (input as Record<string, unknown>) : {};
  const question = stringOr(raw['question'], 'I need your input to continue.');
  const actionSummary = stringOr(raw['actionSummary'], question);
  const parsed = ElicitationRequestSchema.safeParse({
    question,
    actionSummary,
    spec: specFromToolInput(raw),
    timeoutPolicy: raw['timeoutPolicy'],
    autoResolveValue: raw['autoResolveValue'] ?? null,
    autoResolveReason:
      typeof raw['autoResolveReason'] === 'string' ? raw['autoResolveReason'] : null,
    timeSensitive: raw['timeSensitive'] === true,
  });
  /* v8 ignore next -- @preserve defensive: every branch above produces a parseable request */
  if (!parsed.success) throw new Error('ask_user input could not be normalized');
  return parsed.data;
}
