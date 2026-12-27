'use client';

/**
 * `@docket/ui` — compact tabular-nums delta summary for text and field diffs.
 */
import type * as React from 'react';

import type { DiffStats } from '../../lib/text-diff';
import { cn } from '../../lib/utils';

/** Props for {@link DiffStatsBadge}. */
export interface DiffStatsBadgeProps {
  /** Computed diff statistics. */
  readonly stats: DiffStats;
  /** Whether to report word counts or line counts. Defaults to `words`. */
  readonly unit?: 'words' | 'lines';
  readonly className?: string;
}

function unitLabel(count: number, unit: 'words' | 'lines'): string {
  const singular = unit === 'words' ? 'word' : 'line';
  return `${String(count)} ${count === 1 ? singular : `${singular}s`}`;
}

function statsAriaLabel(added: number, removed: number, unit: 'words' | 'lines'): string {
  const parts: string[] = [];
  if (added > 0) parts.push(`${unitLabel(added, unit)} added`);
  if (removed > 0) parts.push(`${unitLabel(removed, unit)} removed`);
  return parts.join(', ');
}

/**
 * Renders a compact `+N −M` summary for a diff, or quiet `Added` / `Cleared` copy when one side was empty.
 */
export function DiffStatsBadge({
  stats,
  unit = 'words',
  className,
}: DiffStatsBadgeProps): React.JSX.Element | null {
  if (stats.kind === 'unchanged') return null;

  const added = unit === 'words' ? stats.wordsAdded : stats.linesAdded;
  const removed = unit === 'words' ? stats.wordsRemoved : stats.linesRemoved;

  if (added === 0 && removed === 0) {
    const label = stats.kind === 'added' ? 'Added' : stats.kind === 'removed' ? 'Cleared' : null;
    if (!label) return null;
    return (
      <span className={cn('text-label-medium text-on-surface-variant shrink-0', className)}>
        {label}
      </span>
    );
  }

  return (
    <span
      aria-label={statsAriaLabel(added, removed, unit)}
      className={cn(
        'text-label-medium inline-flex shrink-0 items-center gap-1.5 font-mono tabular-nums',
        className,
      )}
    >
      {added > 0 ? <span className="text-diff-on-added-container">+{added}</span> : null}
      {removed > 0 ? <span className="text-diff-on-removed-container">−{removed}</span> : null}
    </span>
  );
}
