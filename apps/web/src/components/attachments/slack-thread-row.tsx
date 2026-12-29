'use client';

/**
 * Quiet monochrome row for a `slack_thread` attachment inside a Task or Project's Resources tab.
 *
 * @remarks
 * Follows `docs/design/craft-rubric.md`: neutral MD3 surfaces, IBM Plex Sans + Mono for
 * timestamps and reply counts, zero decorative color, and click opens the right-side thread drawer.
 */
import { MessageSquare } from '@docket/ui/icons';
import { focusRing } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { JSX } from 'react';

/** Display metadata for one linked Slack thread row. */
export interface SlackThreadRowData {
  readonly attachmentId: string;
  readonly channelName: string;
  readonly authorDisplayName: string | null;
  readonly timestamp: string | null;
  readonly replyCount: number;
  readonly snippet: string;
}

/** Props for {@link SlackThreadRow}. */
export interface SlackThreadRowProps {
  readonly thread: SlackThreadRowData;
  readonly onOpen: (attachmentId: string) => void;
  readonly className?: string | undefined;
}

function formatShortTimestamp(raw: string | null): string | null {
  if (!raw) return null;
  const numeric = Number(raw);
  const date = Number.isFinite(numeric) && numeric > 0 ? new Date(numeric * 1000) : new Date(raw);
  if (Number.isNaN(date.getTime())) return null;
  return date.toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

function formatReplyCount(count: number): string {
  return count === 1 ? '1 reply' : `${String(count)} replies`;
}

/** Monochrome `slack_thread` attachment row that opens the live thread drawer on click. */
export function SlackThreadRow({ thread, onOpen, className }: SlackThreadRowProps): JSX.Element {
  const channelLabel = `#${thread.channelName.replace(/^#/, '')}`;
  const formattedTime = formatShortTimestamp(thread.timestamp);
  const replyLabel = formatReplyCount(thread.replyCount);

  return (
    <button
      type="button"
      onClick={() => {
        onOpen(thread.attachmentId);
      }}
      className={cn(
        'hover:bg-surface-container-high bg-surface-container-low text-on-surface flex w-full items-start gap-3 rounded-lg px-3 py-2.5 text-left transition-colors duration-(--dur-fast) ease-(--ease-out)',
        focusRing,
        className,
      )}
    >
      <span className="bg-surface-container text-on-surface-variant mt-0.5 flex size-8 shrink-0 items-center justify-center rounded-md">
        <MessageSquare aria-hidden className="size-4" />
      </span>
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
          <span className="text-title-small text-on-surface">{channelLabel}</span>
          {thread.authorDisplayName ? (
            <span className="text-label-medium text-on-surface-variant truncate">
              {thread.authorDisplayName}
            </span>
          ) : null}
          {formattedTime ? (
            <span className="text-label-medium text-on-surface-variant font-mono">
              {formattedTime}
            </span>
          ) : null}
          <span className="text-label-medium text-on-surface-variant ml-auto font-mono">
            {replyLabel}
          </span>
        </span>
        {thread.snippet ? (
          <span className="text-body-small text-on-surface-variant line-clamp-2 block break-words">
            {thread.snippet}
          </span>
        ) : null}
      </span>
    </button>
  );
}
