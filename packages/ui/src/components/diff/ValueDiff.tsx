'use client';

/**
 * `@docket/ui` — inline before/after comparison for scalar values such as status, priority, dates, and owners.
 */
import type * as React from 'react';

import { cn } from '../../lib/utils';

/** Props for {@link ValueDiff}. */
export interface ValueDiffProps {
  /** Earlier display value, or `null` when previously unset. */
  readonly from: string | null;
  /** New display value, or `null` when cleared. */
  readonly to: string | null;
  /** Optional field label rendered ahead of the transition. */
  readonly label?: string | undefined;
  /** Copy shown when `from` is empty. Defaults to `"Not set"`. */
  readonly emptyLabel?: string | undefined;
  /** Copy shown when `to` is empty. Defaults to `"Not set"`. */
  readonly clearedLabel?: string | undefined;
  readonly className?: string | undefined;
}

/**
 * Renders a scalar value transition with tinted removed/added chips and screen-reader labels.
 */
export function ValueDiff({
  from,
  to,
  label,
  emptyLabel = 'Not set',
  clearedLabel = 'Not set',
  className,
}: ValueDiffProps): React.JSX.Element {
  const hasFrom = from !== null && from.length > 0;
  const hasTo = to !== null && to.length > 0;

  return (
    <div
      className={cn(
        'text-body-medium flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1',
        className,
      )}
    >
      {label ? (
        <span className="text-label-medium text-on-surface-variant shrink-0">{label}</span>
      ) : null}
      <span className="sr-only">Before </span>
      {hasFrom ? (
        <span className="bg-diff-removed-container text-diff-on-removed-container rounded-corner-xs max-w-full px-1.5 py-0.5 [overflow-wrap:anywhere] line-through decoration-current/60">
          {from}
        </span>
      ) : (
        <span className="text-on-surface-variant italic">{emptyLabel}</span>
      )}
      <span aria-hidden="true" className="text-on-surface-variant shrink-0">
        →
      </span>
      <span className="sr-only"> After </span>
      {hasTo ? (
        <span className="bg-diff-added-container text-diff-on-added-container text-body-medium-emphasized rounded-corner-xs max-w-full px-1.5 py-0.5 [overflow-wrap:anywhere]">
          {to}
        </span>
      ) : (
        <span className="text-on-surface-variant italic">{clearedLabel}</span>
      )}
    </div>
  );
}
