/**
 * Say which value the server rejected and why, from the stable reason codes on a 422.
 *
 * @remarks
 * Reads only {@link FieldIssue} codes and bounds, never server prose. Only fields a person fills in
 * are named: an internal field such as a revision number has no label here, so the operation's own
 * sentence stands alone instead of showing a name nobody would recognise.
 */
import type { FieldIssue, Problem } from './contracts/errors';

/** The per-field issues a validation Problem carries. */
export type FieldErrors = NonNullable<Problem['fieldErrors']>;

/** What people call each field they can fill in, keyed by the last segment of its path. */
const FIELD_LABELS: Readonly<Record<string, string>> = {
  body: 'Text',
  color: 'Color',
  content: 'Text',
  description: 'Description',
  displayName: 'Name',
  dueDate: 'Due date',
  email: 'Email address',
  endDate: 'End date',
  endsAt: 'End time',
  estimateMinutes: 'Estimate',
  goal: 'Goal',
  key: 'Key',
  label: 'Label',
  message: 'Message',
  name: 'Name',
  note: 'Note',
  phone: 'Phone number',
  phoneNumber: 'Phone number',
  reason: 'Reason',
  serverUrl: 'Server address',
  slug: 'URL name',
  startDate: 'Start date',
  startsAt: 'Start time',
  summary: 'Summary',
  targetDate: 'Target date',
  text: 'Text',
  title: 'Title',
  toolPrefix: 'Tool prefix',
  url: 'Web address',
};

/**
 * The reason to show for a rejected form: the first issue on a field the person can recognise.
 *
 * @param fieldErrors - The issues from the validation Problem, keyed by field path.
 * @returns one plain sentence, or `undefined` when no named field is at fault.
 */
export function fieldReason(fieldErrors: FieldErrors | undefined): string | undefined {
  for (const [path, issues] of Object.entries(fieldErrors ?? {})) {
    const field =
      path
        .split('.')
        .filter((part) => !/^\d+$/.test(part))
        .pop() ?? '';
    const label = Object.hasOwn(FIELD_LABELS, field) ? FIELD_LABELS[field] : undefined;
    const [issue] = issues;
    if (label && issue) return sentenceFor(label, issue);
  }
  return undefined;
}

/** The bound of a length or size issue, worded for what it measures. */
function amount(count: number, origin: string | undefined): string {
  if (origin === 'string') return `${count.toLocaleString('en-US')} characters`;
  return `${count.toLocaleString('en-US')} items`;
}

/** Why a value over its upper bound was rejected. */
function tooBig(label: string, issue: FieldIssue): string | undefined {
  if (issue.maximum === undefined) return `${label} is too long.`;
  if (issue.origin === 'number') {
    return `${label} can be at most ${issue.maximum.toLocaleString('en-US')}.`;
  }
  if (issue.origin === 'array')
    return `${label} can have at most ${amount(issue.maximum, 'array')}.`;
  return `${label} can be at most ${amount(issue.maximum, 'string')}.`;
}

/** Why a value under its lower bound was rejected. */
function tooSmall(label: string, issue: FieldIssue): string {
  const { minimum, origin } = issue;
  if (minimum === undefined || (minimum <= 1 && origin !== 'number'))
    return `${label} is required.`;
  if (origin === 'number') return `${label} must be at least ${minimum.toLocaleString('en-US')}.`;
  return `${label} needs at least ${amount(minimum, origin)}.`;
}

/** Why a value in the wrong shape was rejected. */
function badFormat(label: string, issue: FieldIssue): string {
  if (issue.format === 'email') return 'Enter a valid email address.';
  if (issue.format === 'url') return 'Enter a full web address, such as https://example.com.';
  return `Check the ${label.toLowerCase()}.`;
}

/** The sentence for one issue on one named field. */
function sentenceFor(label: string, issue: FieldIssue): string | undefined {
  if (issue.code === 'too_big') return tooBig(label, issue);
  if (issue.code === 'too_small') return tooSmall(label, issue);
  if (issue.code === 'invalid_format') return badFormat(label, issue);
  return `Check the ${label.toLowerCase()}.`;
}
