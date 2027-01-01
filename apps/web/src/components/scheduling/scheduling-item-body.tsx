'use client';

import type { CSSProperties, JSX, MouseEventHandler, PointerEventHandler, ReactNode } from 'react';

import { useIsScheduleItemRunning } from './scheduling-now';
import type { ScheduleItem, ScheduleItemDensity } from './scheduling-types';

/**
 * Pin an item's label row to the top of the *visible* canvas while the item is still on screen.
 *
 * @remarks
 * A meeting that started before the current scroll position used to paint as a bare coloured
 * rectangle: its title and time sat at the item's own top edge, which was above the fold. The event
 * most likely to matter — the one happening right now — was the one with no label.
 *
 * `position: sticky` fixes that only if nothing between the label and the scroll container
 * establishes its own scrollport, which is why the body below is **not** `overflow-hidden`; the
 * truncating spans do the clipping instead. Sticky is bounded by its containing block, so the label
 * still leaves with the item rather than escaping into the next one, and the offset is the measured
 * height of the canvas's own sticky header (published by `scheduling-canvas.tsx`) so a clamped label
 * lands below the lane headings rather than underneath them.
 */
const STICKY_LABEL_STYLE = { top: 'var(--schedule-sticky-top, 0px)' } satisfies CSSProperties;

/**
 * Break the current-time line around a label instead of letting it strike the words out.
 *
 * @remarks
 * The line runs beneath every item, but timeboxes and other provisional items have translucent
 * fills, so it showed through behind their text and read as a strikethrough. Each label paints the
 * colours it already sits on (surface, today's lane tint, the item's fill), which hides the line
 * behind the words and leaves it visible across the rest of the item. Only the item the line
 * crosses gets a backing.
 */
const LABEL_BACKING_CLASS =
  '-mx-1 w-fit max-w-[calc(100%+0.5rem)] px-1 bg-surface bg-(image:--schedule-label-backing)';

const LABEL_BACKING_STYLE = {
  '--schedule-label-backing':
    'linear-gradient(var(--schedule-item-fill), var(--schedule-item-fill)), linear-gradient(color-mix(in oklab, var(--color-primary-container) 10%, transparent), color-mix(in oklab, var(--color-primary-container) 10%, transparent))',
} as CSSProperties;

/** Props for the openable/movable or intentionally static body of one timed item. */
interface SchedulingItemBodyProps {
  readonly item: ScheduleItem;
  readonly density: ScheduleItemDensity;
  /** Rendered card height in pixels, which sets how many title lines fit. */
  readonly height: number;
  /** Rendered card width after collision placement and consumer-owned leading context. */
  readonly width: number;
  readonly timeRange: string;
  readonly content: ReactNode;
  readonly readOnlyDescriptionId: string;
  readonly editable: boolean;
  readonly openable: boolean;
  readonly movable: boolean;
  readonly onPointerDown: PointerEventHandler<HTMLButtonElement>;
  readonly onClick: MouseEventHandler<HTMLButtonElement>;
}

/**
 * How many lines of title a card can show without spilling past its measured bounds.
 *
 * @remarks
 * The old rule was `truncate` at every height, so a two-hour meeting rendered one clipped line
 * followed by 180px of empty fill. Height supplies a line budget, while width prevents narrow
 * collision columns from turning each word into its own line. The result stays capped at three
 * because a fourth line is a description, not a title, and a card is not a reading surface.
 */
function titleLineClamp(height: number, width: number): 1 | 2 | 3 {
  if (width < 96 || height < 64) return 1;
  if (width < 136 || height < 96) return 2;
  return 3;
}

const TITLE_CLAMP_CLASS = {
  1: 'line-clamp-1',
  2: 'line-clamp-2',
  3: 'line-clamp-3',
} as const;

/**
 * The one-line title style that fits inside a block under 24px tall without being cut off.
 *
 * @remarks
 * Line height equals the font size, and the block's 1px borders take 2px. Only the width is clipped,
 * because clipping the height at that line height would cut the tails off g and y. A block under 16px
 * (about eleven minutes on the planner's agenda) has no room for a line at the smallest text size, so
 * its title is left to screen readers, the tooltip and, in the planner, the list of short blocks under
 * the agenda.
 */
function markerTitleClass(height: number): string {
  if (height < 16) return 'sr-only';
  return 'sticky block overflow-x-clip text-ellipsis whitespace-nowrap text-label-large leading-(--text-label-large)';
}

/** Render the visible title/time content shared by interactive and opaque item bodies. */
function ItemBodyContent({
  item,
  density,
  height,
  width,
  timeRange,
  content,
}: Pick<
  SchedulingItemBodyProps,
  'item' | 'density' | 'height' | 'width' | 'timeRange' | 'content'
>): JSX.Element {
  const running = useIsScheduleItemRunning(item);
  const labelClass = running ? LABEL_BACKING_CLASS : 'w-full';
  const labelStyle = running
    ? { ...STICKY_LABEL_STYLE, ...LABEL_BACKING_STYLE }
    : STICKY_LABEL_STYLE;
  const startOnly = width < 136 && timeRange.includes(' – ');
  const visibleTime = startOnly ? (timeRange.split(' – ')[0] ?? timeRange) : timeRange;
  // A block too short for a time line still shows its title when one line fits.
  if (density === 'marker') {
    return (
      <span className={`${markerTitleClass(height)} ${labelClass}`} style={labelStyle}>
        {content}
      </span>
    );
  }

  if (density === 'compact') {
    return (
      <span className={`sticky block truncate ${labelClass}`} style={labelStyle}>
        {content}
        <span aria-hidden="true"> · </span>
        <span
          aria-hidden={startOnly || undefined}
          className="text-body-medium text-(--schedule-item-foreground) tabular-nums"
        >
          {visibleTime}
        </span>
        {startOnly ? <span className="sr-only">{timeRange}</span> : null}
      </span>
    );
  }

  // A full-height card has room for the readable 14px title; the time line stays one step down at
  // the 12px floor. Nothing on a calendar card is ever rendered below 12px.
  //
  // `line-clamp-*` sets `overflow: hidden` on the *title span only*. The body above must stay
  // unclipped or it establishes a scrollport and strands the sticky label (see
  // {@link STICKY_LABEL_STYLE}); a clipped grandchild does not.
  return (
    <span className="sticky flex min-w-0 flex-col" style={labelStyle}>
      {/* No `block` beside `line-clamp-*`: both utilities set `display`, and whichever Tailwind
          emits later wins regardless of the order they appear in this attribute. `block` won, the
          clamp silently did nothing, and a long title ran straight out of the bottom of its own
          card. `line-clamp-*` already supplies the `-webkit-box` display it needs. */}
      <span
        className={`text-title-small ${labelClass} ${TITLE_CLAMP_CLASS[titleLineClamp(height, width)]}`}
      >
        {content}
      </span>
      <span
        aria-hidden={startOnly || undefined}
        className={`text-body-medium block truncate text-(--schedule-item-foreground) tabular-nums ${labelClass}`}
      >
        {visibleTime}
      </span>
      {startOnly ? <span className="sr-only">{timeRange}</span> : null}
    </span>
  );
}

/** Render readable timed-item content without presenting controls the item cannot use. */
export function SchedulingItemBody(props: SchedulingItemBodyProps): JSX.Element {
  const { item, density, timeRange, readOnlyDescriptionId, editable, openable, movable } = props;
  // No `overflow-hidden` on a labelled body: it would establish a scrollport of its own and strand
  // the sticky label at the item's top edge (see {@link STICKY_LABEL_STYLE}). The label's own
  // `truncate` clips instead, and the canvas clips everything past its edges.
  // A compact card can be as short as 24px, and its one 20px line plus `py-1` needs 28px, so the
  // line's descenders ran under the card's bottom edge. Compact keeps 2px of top room instead.
  const bodyClassName =
    density === 'marker'
      ? 'text-(--schedule-item-foreground) focus-visible:ring-ring relative z-10 flex size-full min-w-0 flex-col justify-center rounded-sm px-1.5 text-left outline-none focus-visible:ring-2 focus-visible:ring-inset'
      : `text-(--schedule-item-foreground) text-label-large focus-visible:ring-ring relative z-10 flex size-full min-w-0 flex-col rounded-sm px-1.5 ${density === 'compact' ? 'py-0.5' : 'py-1'} text-left outline-none focus-visible:ring-2 focus-visible:ring-inset`;
  const describedBy = !editable && item.readOnlyLabel ? readOnlyDescriptionId : undefined;
  const title = `${item.title} · ${timeRange}`;
  const children = <ItemBodyContent {...props} />;
  // Every density now renders the title as visible text, so the control is named by its own
  // content. The marker density used to be the exception — a bare coloured bar with an `aria-label`
  // and an `sr-only` twin — and both of those are gone with the bar. Only the time range is still
  // unrenderable in an 18px box, so it alone stays screen-reader-only, with the comma that keeps
  // the announcement reading as `Title, 9:00 AM – 9:05 AM` rather than running the two together.
  const timeRangeLabel =
    density === 'marker' ? <span className="sr-only">{`, ${timeRange}`}</span> : null;

  if (!openable && !movable) {
    return (
      <div
        aria-describedby={describedBy}
        className={bodyClassName}
        data-schedule-item-body={item.id}
        title={title}
      >
        {children}
        {timeRangeLabel}
      </div>
    );
  }

  return (
    <button
      type="button"
      aria-describedby={describedBy}
      className={`${bodyClassName} ${movable ? 'cursor-grab active:cursor-grabbing' : ''}`}
      data-schedule-item-body={item.id}
      title={title}
      onPointerDown={movable ? props.onPointerDown : undefined}
      onClick={openable ? props.onClick : undefined}
    >
      {children}
      {timeRangeLabel}
    </button>
  );
}
