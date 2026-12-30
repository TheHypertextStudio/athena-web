'use client';

/**
 * `timeline` — collapsible group band header rendered in the label column.
 */
import { cn } from '@docket/ui';
import { ChevronDown, ChevronRight } from '@docket/ui/icons';
import type { JSX } from 'react';

import type { GroupTrack } from './timeline-layout';

/** Horizontal padding inside the label column, aligned to the page's own gutters. */
const LABEL_PAD_CLASS = 'px-3 @2xl:px-6';

/** Props for {@link TimelineGroupHeader}. */
export interface TimelineGroupHeaderProps {
  /** The group header track geometry and state. */
  readonly track: GroupTrack;
  /** Optional deterministic accent color rendered beside the group label. */
  readonly dotColor: string | undefined;
  /** Toggle this group's collapsed state. */
  readonly onToggle: (groupId: string) => void;
}

/**
 * Render one collapsible swimlane group header row.
 *
 * @param props - The {@link TimelineGroupHeaderProps}.
 * @returns the clickable group header row.
 */
export function TimelineGroupHeader({
  track,
  dotColor,
  onToggle,
}: TimelineGroupHeaderProps): JSX.Element {
  return (
    <div
      role="row"
      data-timeline-track="group"
      className="bg-surface-container/50 absolute inset-x-0 flex items-center"
      style={{ top: track.top, height: track.height }}
    >
      <button
        type="button"
        aria-expanded={!track.collapsed}
        onClick={() => {
          onToggle(track.id);
        }}
        className={cn(
          'hover:bg-surface-container-high focus-visible:ring-ring flex h-full w-full items-center gap-2 text-left transition-colors focus-visible:ring-2 focus-visible:outline-none focus-visible:ring-inset',
          LABEL_PAD_CLASS,
        )}
      >
        {track.collapsed ? (
          <ChevronRight className="text-on-surface-variant size-3.5 shrink-0" aria-hidden="true" />
        ) : (
          <ChevronDown className="text-on-surface-variant size-3.5 shrink-0" aria-hidden="true" />
        )}
        {dotColor ? (
          <span
            aria-hidden="true"
            className="size-2 shrink-0 rounded-full"
            style={{ backgroundColor: dotColor }}
          />
        ) : null}
        <span className="text-on-surface text-label-large truncate">{track.label}</span>
        <span className="text-on-surface-variant/70 text-label-medium shrink-0 tabular-nums">
          {track.count}
        </span>
      </button>
    </div>
  );
}
