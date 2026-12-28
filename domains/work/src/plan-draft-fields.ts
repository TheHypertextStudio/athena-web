/**
 * `domains/work/src/plan-draft-fields.ts` — allowed field sets, clearing, and field validation.
 */
import { InitiativePriority } from './contracts/initiative';
import type {
  PlanNode,
  PlanNodeFields,
  PlanNodeFieldsPatch,
  PlanNodeKind,
} from './contracts/plan-draft';
import { TASK_DATE_MAX, TASK_DATE_MIN } from './contracts/task';
import { PlanOpError } from './plan-draft-rules';

/** Which fields each kind carries. */
export const FIELDS_BY_KIND: Readonly<Record<PlanNodeKind, ReadonlySet<keyof PlanNodeFields>>> = {
  initiative: new Set([
    'title',
    'summary',
    'description',
    'status',
    'priority',
    'health',
    'updateCadence',
    'ownerId',
    'leadTeamId',
    'goal',
    'labelIds',
    'targetDate',
    'targetDateResolution',
  ]),
  program: new Set([
    'title',
    'summary',
    'description',
    'status',
    'health',
    'visibility',
    'updateCadence',
    'ownerId',
    'teamId',
    'labelIds',
  ]),
  project: new Set([
    'title',
    'summary',
    'description',
    'status',
    'priority',
    'health',
    'visibility',
    'leadId',
    'teamId',
    'labelIds',
    'startDate',
    'startDateResolution',
    'targetDate',
    'targetDateResolution',
  ]),
  milestone: new Set(['title', 'description', 'targetDate', 'sort']),
  task: new Set([
    'title',
    'summary',
    'description',
    'status',
    'priority',
    'visibility',
    'assigneeId',
    'delegateId',
    'teamId',
    'cycleId',
    'milestoneRef',
    'milestoneId',
    'labelIds',
    'startDate',
    'dueDate',
    'estimate',
    'estimateMinutes',
  ]),
};

/** Optional fields that `null` removes from stored `PlanNodeFields`. */
export const CLEAR_BY_DELETE: ReadonlySet<string> = new Set([
  'summary',
  'description',
  'status',
  'priority',
  'health',
  'visibility',
  'updateCadence',
]);

/** The template keys a kind merges, in the order they are copied. */
export const TEMPLATE_FIELD_KEYS: Readonly<Record<PlanNodeKind, readonly string[]>> = {
  initiative: ['summary', 'description', 'status', 'priority', 'updateCadence', 'health'],
  program: ['summary', 'description', 'status', 'health', 'visibility'],
  project: ['summary', 'description', 'status', 'health', 'priority'],
  milestone: [],
  task: ['summary', 'description', 'priority', 'labelIds', 'state', 'estimate', 'estimateMinutes'],
};

/** Reject fields a node kind cannot carry and `urgent` priority on initiatives. */
export function assertFieldsForKind(
  index: number,
  kind: PlanNodeKind,
  fields: Readonly<Record<string, unknown>>,
): void {
  for (const key of Object.keys(fields) as (keyof PlanNodeFields)[]) {
    if (!FIELDS_BY_KIND[kind].has(key)) {
      throw new PlanOpError(index, `ops.${index}.fields.${key}`, `A ${kind} has no ${key}.`);
    }
  }
  if (
    kind === 'initiative' &&
    fields['priority'] !== undefined &&
    fields['priority'] !== null &&
    !InitiativePriority.safeParse(fields['priority']).success
  ) {
    throw new PlanOpError(
      index,
      `ops.${index}.fields.priority`,
      'An initiative priority cannot be urgent.',
      InitiativePriority.options,
    );
  }
}

/** Reject out-of-range task dates and `dueDate < startDate`. */
export function assertTaskDateWindow(index: number, node: PlanNode): void {
  if (node.kind !== 'task') return;
  for (const field of ['startDate', 'dueDate'] as const) {
    const day = node.fields[field];
    if (typeof day !== 'string') continue;
    if (day < TASK_DATE_MIN || day > TASK_DATE_MAX) {
      throw new PlanOpError(
        index,
        `ops.${index}.fields.${field}`,
        `Date must fall between ${TASK_DATE_MIN} and ${TASK_DATE_MAX}.`,
      );
    }
  }
  if (
    typeof node.fields.startDate === 'string' &&
    typeof node.fields.dueDate === 'string' &&
    node.fields.dueDate < node.fields.startDate
  ) {
    throw new PlanOpError(
      index,
      `ops.${index}.fields.dueDate`,
      'Due date cannot fall before the anticipated start date.',
    );
  }
}

/** Merge a patch into stored fields: `undefined` leaves untouched, `null` deletes clearable keys. */
export function mergeFields(base: PlanNodeFields, patch: PlanNodeFieldsPatch): PlanNodeFields {
  const entries = new Map<string, unknown>(Object.entries(base));
  for (const [key, value] of Object.entries(patch)) {
    if (value === undefined) continue;
    if (value === null && CLEAR_BY_DELETE.has(key)) entries.delete(key);
    else entries.set(key, value);
  }
  return Object.fromEntries(entries) as PlanNodeFields;
}
