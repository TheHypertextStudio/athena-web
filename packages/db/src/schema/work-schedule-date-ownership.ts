/** Referenced work item inside a native schedule date anchor. */
export interface NativeScheduleWorkRef {
  readonly kind: 'task' | 'project' | 'milestone';
  readonly id: string;
}

/** Offset applied to a field-derived schedule date anchor. */
export interface NativeScheduleDateOffset {
  readonly days: number;
  readonly unit: 'calendar' | 'working';
}

/** Run-relative field anchor source. */
export interface NativeScheduleRunFieldSource {
  readonly kind: 'run';
}

/** Work-date field anchor source. */
export interface NativeScheduleWorkDateFieldSource {
  readonly kind: 'work_date';
  readonly work: NativeScheduleWorkRef;
  readonly field: 'startDate' | 'dueDate' | 'targetDate';
}

/** After-completion field anchor source. */
export interface NativeScheduleAfterCompletionFieldSource {
  readonly kind: 'after_completion';
  readonly works: readonly NativeScheduleWorkRef[];
}

/** Anchor source variants for a field-derived schedule date. */
export type NativeScheduleDateFieldSource =
  | NativeScheduleRunFieldSource
  | NativeScheduleWorkDateFieldSource
  | NativeScheduleAfterCompletionFieldSource;

/** Run-anchored native schedule date variant. */
export interface NativeScheduleRunAnchor {
  readonly kind: 'run';
}

/** Work-anchored native schedule date variant. */
export interface NativeScheduleWorkAnchor {
  readonly kind: 'work';
  readonly id: string;
  readonly offsetDays: number;
}

/** Absent native schedule date variant. */
export interface NativeScheduleAbsentAnchor {
  readonly kind: 'absent';
}

/** Field-anchored native schedule date variant. */
export interface NativeScheduleFieldAnchor {
  readonly kind: 'field';
  readonly source: NativeScheduleDateFieldSource;
  readonly offset: NativeScheduleDateOffset;
}

/** Anchor union describing how a native schedule date is derived. */
export type NativeScheduleDateAnchor =
  | NativeScheduleRunAnchor
  | NativeScheduleWorkAnchor
  | NativeScheduleAbsentAnchor
  | NativeScheduleFieldAnchor;

/** Private native date ownership registered from an applied claim and its actual work receipt.
 * Source-derived dates remain managed even if ordinary blueprint planning called their override
 * manual. Only explicit saved draft dates or subsequent foreground writes pin these facts.
 */
export interface NativeScheduleDateOwnership {
  readonly rootKey: string;
  readonly path: readonly string[];
  readonly kind: 'task' | 'project' | 'milestone';
  readonly id: string;
  readonly field: 'startDate' | 'dueDate' | 'targetDate';
  readonly anchor: NativeScheduleDateAnchor;
  readonly manual: boolean;
  readonly lastDerivedDate: string | null;
}
import { foreignKey, uniqueIndex, type AnyPgColumn } from 'drizzle-orm/pg-core';

/** A stable same-tenant successor link without reusing the provider's occurrence key namespace. */
export function nativeScheduleOccurrenceConstraints(t: {
  id: AnyPgColumn;
  organizationId: AnyPgColumn;
  continuedFromOccurrenceId: AnyPgColumn;
}): (ReturnType<typeof foreignKey> | ReturnType<ReturnType<typeof uniqueIndex>['on']>)[] {
  return [
    uniqueIndex('schedule_occurrence_tenant_identity_unique').on(t.id, t.organizationId),
    uniqueIndex('schedule_occurrence_continuation_unique').on(t.continuedFromOccurrenceId),
    foreignKey({
      name: 'schedule_occurrence_continuation_tenant_fk',
      columns: [t.continuedFromOccurrenceId, t.organizationId],
      foreignColumns: [t.id, t.organizationId],
    }).onDelete('restrict'),
  ];
}
