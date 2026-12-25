/**
 * `athena` — plain-language descriptions of one call to Docket's `update` tool.
 *
 * @remarks
 * `update` changes any kind of work: its input names what to change (`scope`) and the new values
 * (`set`). A person approves that call, so every field it sets has to be named here. A field this
 * module does not know still reads as "Change the …" rather than being left out.
 */
import { DEFAULT_WORK_STATUSES } from '@docket/work/work-status-contract';

/**
 * Default task-status labels, keyed by the seed status key an agent proposes into `state`.
 *
 * @remarks
 * A workspace can rename or replace its own status set, and this module has no access to that
 * registry — it only ever sees the raw proposed value. These are the seed keys every workspace
 * starts from ({@link DEFAULT_WORK_STATUSES}), read from there rather than duplicated, so a status
 * key this module hasn't seen still falls back to {@link humanizeKey} instead of a blank label.
 */
const TASK_STATUS_LABELS: Readonly<Record<string, string>> = Object.fromEntries(
  DEFAULT_WORK_STATUSES.task.map((status) => [status.key, status.name] as const),
);

/** Turn a `snake_case` key into `Title Case` words, for a status this module hasn't seen. */
function humanizeKey(key: string): string {
  return key
    .split('_')
    .filter((part) => part.length > 0)
    .map((part) => `${part.charAt(0).toUpperCase()}${part.slice(1)}`)
    .join(' ');
}

/** The label for a proposed state: its workspace-default name, or the raw key in words. */
export function stateLabel(value: unknown): string {
  if (typeof value !== 'string' || value.length === 0) return String(value);
  return TASK_STATUS_LABELS[value] ?? humanizeKey(value);
}

/** Matches a record id, which is never shown to a person. */
const RECORD_ID = /^[0-9A-HJKMNP-TV-Z]{26}$/i;

/** `startDateResolution` in words: "start date resolution". */
function fieldNoun(field: string): string {
  return field.replace(/[A-Z]/g, (letter) => ` ${letter.toLowerCase()}`);
}

/** Describe one field by its noun and new value, without ever printing a record id. */
function describeSetting(field: string, value: unknown): string {
  const noun = fieldNoun(field);
  if (value === null || value === '') return `Clear the ${noun}`;
  if (typeof value !== 'string' || RECORD_ID.test(value)) return `Change the ${noun}`;
  return `Set the ${noun} to ${value}`;
}

/** Describe a `YYYY-MM-DD` value as a person reads a date. */
function describeDate(field: string, value: unknown): string {
  const date = typeof value === 'string' ? new Date(`${value}T00:00:00Z`) : null;
  if (!date || Number.isNaN(date.getTime())) return describeSetting(field, value);
  const label = date.toLocaleDateString(undefined, { dateStyle: 'medium', timeZone: 'UTC' });
  return `Set the ${fieldNoun(field)} to ${label}`;
}

/** Fields whose sentence is not the plain "Set the … to …". */
const DESCRIBERS: Readonly<Record<string, (value: unknown) => string>> = {
  state: (value) => `Move to ${stateLabel(value)}`,
  status: (value) => `Move to ${stateLabel(value)}`,
  title: (value) => `Rename to "${String(value)}"`,
  description: (value) => (value === '' ? 'Clear the description' : 'Rewrite the description'),
  priority: (value) => `Set the priority to ${stateLabel(value)}`,
  health: (value) => `Set the health to ${stateLabel(value)}`,
  dueDate: (value) => describeDate('dueDate', value),
  startDate: (value) => describeDate('startDate', value),
  targetDate: (value) => describeDate('targetDate', value),
};

/** The kinds of work `update` changes, as more than one of them reads. */
const ENTITY_PLURAL: Readonly<Record<string, string>> = {
  task: 'tasks',
  project: 'projects',
  program: 'programs',
  initiative: 'initiatives',
};

/** Read a value as a plain object, or an empty one when it isn't. */
function asRecord(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? (value as Readonly<Record<string, unknown>>)
    : {};
}

/** How many items the call changes, when that is not exactly one: "3 tasks". */
function scopePhrase(input: Readonly<Record<string, unknown>>): readonly string[] {
  const ids = asRecord(input['scope'])['ids'];
  const plural = ENTITY_PLURAL[String(input['entity'])] ?? 'items';
  if (!Array.isArray(ids)) return [`Every matching ${plural.slice(0, -1)}`];
  return ids.length === 1 ? [] : [`${String(ids.length)} ${plural}`];
}

/**
 * Describe one `update` call in plain language.
 *
 * @param input - The call's raw input.
 * @returns the sentence, such as "Move to In Progress · 3 tasks", or `null` when it sets nothing.
 */
export function describeUpdateCall(input: Readonly<Record<string, unknown>>): string | null {
  const changes = Object.entries(asRecord(input['set']))
    // A resolution only says how broad the date beside it is.
    .filter(([field, value]) => value !== undefined && !field.endsWith('Resolution'))
    .map(([field, value]) => DESCRIBERS[field]?.(value) ?? describeSetting(field, value));
  return changes.length === 0 ? null : [...changes, ...scopePhrase(input)].join(' · ');
}
