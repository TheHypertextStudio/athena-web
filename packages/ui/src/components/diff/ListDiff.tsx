'use client';

/**
 * `@docket/ui` — chip-based comparison for list values such as labels or assignees.
 */
import type * as React from 'react';

import { diffList } from '../../lib/text-diff';
import { cn } from '../../lib/utils';
import { surfaceToneColor } from '../../primitives/surface';

/** Props for {@link ListDiff}. */
export interface ListDiffProps {
  /** Earlier values. */
  readonly before: readonly string[];
  /** New values. */
  readonly after: readonly string[];
  /** Copy shown when both lists are empty. Defaults to `"None"`. */
  readonly emptyLabel?: string | undefined;
  readonly className?: string | undefined;
}

/**
 * Renders added, removed, and unchanged items as compact tonal chips.
 */
export function ListDiff({
  before,
  after,
  emptyLabel = 'None',
  className,
}: ListDiffProps): React.JSX.Element {
  const items = diffList(before, after);
  if (items.length === 0) {
    return <p className="text-body-medium text-on-surface-variant italic">{emptyLabel}</p>;
  }

  return (
    <ul className={cn('flex min-w-0 flex-wrap gap-1.5', className)}>
      {items.map((item, index) => (
        <li
          key={`${item.kind}:${item.value}:${String(index)}`}
          className={cn(
            'text-label-medium rounded-corner-xs inline-flex max-w-full items-center gap-1 px-2 py-0.5 [overflow-wrap:anywhere]',
            item.kind === 'added' && 'bg-diff-added-container text-diff-on-added-container',
            item.kind === 'removed' &&
              'bg-diff-removed-container text-diff-on-removed-container line-through decoration-current/60',
            item.kind === 'equal' && cn(surfaceToneColor('card'), 'text-on-surface-variant'),
          )}
        >
          {item.kind === 'added' ? (
            <>
              <span aria-hidden="true">+</span>
              <span className="sr-only">Added </span>
            </>
          ) : null}
          {item.kind === 'removed' ? (
            <>
              <span aria-hidden="true">−</span>
              <span className="sr-only">Removed </span>
            </>
          ) : null}
          <span>{item.value}</span>
        </li>
      ))}
    </ul>
  );
}
