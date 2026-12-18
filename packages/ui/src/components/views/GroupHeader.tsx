'use client';

/**
 * `@docket/ui` — the collapsible group/sub-group header row.
 *
 * @remarks
 * Renders a single boundary row inside the virtualized {@link ListView}: a chevron
 * disclosure, the group label, and an optional count badge. It carries `role="row"` so it
 * lives in the same `role="grid"` as the data rows, plus `aria-expanded` reflecting the
 * collapse state so assistive tech can announce and toggle the group. Activating the header
 * (click, Enter, or Space) calls `onToggle`.
 *
 * Both {@link ListGroup} and {@link ListSubGroup} render through this component; `level`
 * adjusts the indentation so nested sub-groups read as subordinate.
 *
 * Density follows the shared row rhythm — `h-9 px-3 gap-2`, a real `label-large` title (never an
 * uppercase / `tracking-wide` eyebrow), and the inset keyboard-focus ring
 * ({@link focusRingInset}) so a focused header rings exactly like the data rows beneath it.
 */
import * as React from 'react';

import { ChevronDown, ChevronRight } from '../../icons';
import { cn } from '../../lib/utils';
import { focusRingInset } from '../../primitives/focus';
import { surfaceToneColor } from '../../primitives/surface';

/** Props for {@link GroupHeader}. */
export interface GroupHeaderProps {
  /** Stable DOM id used by the owning grid's `aria-activedescendant`. */
  id?: string | undefined;
  /** Logical one-based row position in the owning grid. */
  'aria-rowindex'?: number | undefined;
  /** Stable flattened-entry key for diagnostics and interaction adapters. */
  entryKey?: string | undefined;
  /** Rendered minimum height shared with the owning virtualizer estimate. */
  rowHeight?: number | undefined;
  /** The display-ready group label (entity labels must already be vocabulary-resolved). */
  label: string;
  /** Whether the group is expanded (its descendants are rendered). */
  expanded: boolean;
  /** Toggle the group's collapse state. */
  onToggle: () => void;
  /** Optional number of rows in the group, rendered as a trailing count. */
  count?: number | undefined;
  /** Nesting depth: `0` for a top-level group, `1` for a sub-group. Defaults to `0`. */
  level?: number | undefined;
  /** Optional leading decoration rendered between the chevron and the label (e.g. a StatusIcon). */
  decoration?: React.ReactNode | undefined;
  /** Extra classes merged onto the header row. */
  className?: string | undefined;
}

/**
 * A collapsible boundary header for a {@link ListGroup} or {@link ListSubGroup}.
 *
 * @remarks
 * The header is keyboard-operable on its own (Enter/Space) in addition to the grid-level
 * navigation provided by `useListKeyboard`.
 */
export function GroupHeader({
  id,
  'aria-rowindex': ariaRowIndex,
  entryKey,
  rowHeight,
  label,
  expanded,
  onToggle,
  count,
  level = 0,
  decoration,
  className,
}: GroupHeaderProps): React.JSX.Element {
  const Chevron = expanded ? ChevronDown : ChevronRight;
  const style: React.CSSProperties = {
    ...(rowHeight === undefined ? {} : { '--row-h': `${String(rowHeight)}px` }),
    ...(level > 0 ? { paddingLeft: `${String(level * 1.25 + 0.5)}rem` } : {}),
  };
  return (
    <div
      id={id}
      role="row"
      // The grid's active descendant drives the keyboard; -1 matches the other rows.
      tabIndex={-1}
      aria-rowindex={ariaRowIndex}
      aria-expanded={expanded}
      data-entry-key={entryKey}
      data-row-height={rowHeight}
      data-level={level}
      className={cn(
        surfaceToneColor('canvas'),
        'hover:bg-surface-container-high text-label-large flex w-full cursor-pointer items-center gap-2 px-3 transition-colors outline-none select-none',
        rowHeight === undefined ? 'h-9' : 'min-h-(--row-h)',
        focusRingInset,
        className,
      )}
      onClick={onToggle}
      onKeyDown={(event) => {
        if (event.key === 'Enter' || event.key === ' ') {
          event.preventDefault();
          onToggle();
        }
      }}
      style={style}
    >
      <Chevron aria-hidden="true" className="text-on-surface-variant size-4 shrink-0" />
      {decoration ? <span className="flex shrink-0 items-center">{decoration}</span> : null}
      <span className="truncate">{label}</span>
      {typeof count === 'number' ? (
        <span className="text-on-surface-variant text-body-small ml-1 shrink-0 tabular-nums">
          {count}
        </span>
      ) : null}
    </div>
  );
}
