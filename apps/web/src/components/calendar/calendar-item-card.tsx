'use client';

/**
 * `calendar/calendar-item-card` — the layer-aware presentation for one layered-calendar item.
 *
 * @remarks
 * The full calendar view's and (via the agenda's `calendar_item` seam) the agenda rail's shared
 * item primitive: one component renders every {@link CalendarItemOut.kind} — `provider_event`,
 * `native_block`, `task_timebox`, `availability_block` — through a single set of visuals (a layer
 * color strip and a kind icon) rather than a one-off branch per kind
 * scattered across calendar surfaces (`docs/engineering/specs/calendar-ui.md` acceptance
 * criteria). Drag/resize affordances render only when `item.permissions.canEditCore` — never a
 * dead-looking handle for a read-only item — and read-only items instead surface their reason via
 * an accessible badge, so they stay useful and linkable without a false promise of editability.
 *
 * Purely presentational: it never calls a mutation itself. `onOpen` opens the item workspace
 * dialog; `onDragHandlePointerDown`/`onResizeHandlePointerDown` (only invoked when supplied AND
 * the item is editable) hand the pointer gesture to the caller, which owns the timeline's pixel
 * geometry and the actual `useUpdateCalendarItem` call.
 *
 * A task-shaped item with a `'contained'` task link ({@link containedTaskLink}) grows a
 * {@link TaskTimerButton} beside the read-only badge — a scheduled block *of* a
 * task is exactly where a person starting that work reaches to start tracking it. The control is
 * a sibling of the `onOpen` button, not nested inside it, so it never needs to fight the card's
 * own click-to-open handler.
 */
import type { CalendarItemOut, CalendarLayerOut } from '@docket/planning/calendar-contract';
import { MoreHorizontal, Shield } from '@docket/ui/icons';
import { DRAGGABLE } from '@docket/ui/lib/draggable';
import { cn } from '@docket/ui/lib/utils';
import { surfaceToneColor } from '@docket/ui/primitives';
import { type JSX, type PointerEvent as ReactPointerEvent } from 'react';

import { TaskTimerButton } from '@/components/time-tracking';
import { ObjectSurface } from '@/components/objects/object-surface';
import { useRelationDropTarget } from '@/components/dnd/use-relation-drop-target';

import {
  CALENDAR_ITEM_KIND_ICON,
  CALENDAR_ITEM_KIND_LABEL,
  READ_ONLY_REASON_LABEL,
} from './item-presentation/event-identity';
import { containedTaskLink } from './calendar-item-task-link';

/** How the card lays out: a compact list `row`, or a fill-height timeline `block`. */
export type CalendarItemCardLayout = 'row' | 'block';

/** Stable `view-transition-name` for a calendar item — shared by the card, drawer, and timeline box. */
export function calendarItemTransitionName(itemId: string): string {
  return `calendar-item-${itemId}`;
}

const KIND_ICON = CALENDAR_ITEM_KIND_ICON;
const KIND_LABEL = CALENDAR_ITEM_KIND_LABEL;

/** Local clock label, e.g. `9:30 AM`. */
function formatClock(iso: string): string {
  return new Date(iso).toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
}

/** The card's time label: a clock range in `block` layout, a single start clock in `row`. */
function timeLabel(item: CalendarItemOut, block: boolean): string {
  if (item.startsAt && item.endsAt) {
    return block
      ? `${formatClock(item.startsAt)} – ${formatClock(item.endsAt)}`
      : formatClock(item.startsAt);
  }
  return block ? 'All day' : '—';
}

/** Props for {@link CalendarItemCard}. */
export interface CalendarItemCardProps {
  /** The calendar item to render. */
  item: CalendarItemOut;
  /** The item's owning layer, for its color/title; omitted renders a neutral strip. */
  layer?: CalendarLayerOut;
  /** How the card lays out (default `row`). */
  layout?: CalendarItemCardLayout;
  /** Open the item workspace drawer for this item. */
  onOpen: (itemId: string) => void;
  /**
   * Start a drag-to-move gesture from the card's move handle. Only rendered (and only invoked)
   * when `item.permissions.canEditCore` is true; omit to render no move handle even when
   * editable (e.g. the agenda rail, which has no drag surface to move within).
   */
  onDragHandlePointerDown?: (itemId: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
  /**
   * Start a resize-to-extend gesture from the card's bottom-edge resize handle. Only rendered (and
   * only invoked) when `item.permissions.canEditCore` is true and `layout` is `block`.
   */
  /** Called when the user interacts with the card to warm its detail query. */
  onPrefetch?: (itemId: string) => void;
  onResizeHandlePointerDown?: (itemId: string, event: ReactPointerEvent<HTMLButtonElement>) => void;
}

function CalendarItemActionSlot({
  itemId,
  canEdit,
  timeboxedTask,
  readOnlyLabel,
  onDragHandlePointerDown,
}: {
  readonly itemId: string;
  readonly canEdit: boolean;
  readonly timeboxedTask: ReturnType<typeof containedTaskLink>;
  readonly readOnlyLabel: string | null;
  readonly onDragHandlePointerDown: CalendarItemCardProps['onDragHandlePointerDown'];
}): JSX.Element {
  return (
    <div className="flex shrink-0 items-center gap-1">
      {timeboxedTask ? (
        <TaskTimerButton
          taskId={timeboxedTask.taskId}
          title={timeboxedTask.title}
          controlSize="sm"
          withLabel={false}
        />
      ) : null}
      {readOnlyLabel ? (
        <span
          role="img"
          aria-label={readOnlyLabel}
          title={readOnlyLabel}
          className="text-on-surface-variant [&_svg]:size-4"
        >
          <Shield />
        </span>
      ) : null}
      {canEdit && onDragHandlePointerDown ? (
        <button
          type="button"
          aria-label="Move"
          title="Drag to move"
          onPointerDown={(event) => {
            onDragHandlePointerDown(itemId, event);
          }}
          className="text-on-surface-variant hover:text-on-surface focus-visible:ring-ring cursor-grab touch-none rounded-sm focus-visible:ring-2 focus-visible:outline-none active:cursor-grabbing [&_svg]:size-4"
        >
          <MoreHorizontal />
        </button>
      ) : null}
    </div>
  );
}

/** The shared layered-calendar item card, reshaped by `layout`, gated by the item's permissions. */
export default function CalendarItemCard({
  item,
  layer,
  layout = 'row',
  onOpen,
  onPrefetch,
  onDragHandlePointerDown,
  onResizeHandlePointerDown,
}: CalendarItemCardProps): JSX.Element {
  const block = layout === 'block';
  const Icon = KIND_ICON[item.kind];
  const canEdit = item.permissions.canEditCore;
  const time = timeLabel(item, block);
  const color = layer?.color ?? null;
  const readOnlyLabel = item.permissions.readOnlyReason
    ? READ_ONLY_REASON_LABEL[item.permissions.readOnlyReason]
    : null;

  const metaLine = [KIND_LABEL[item.kind], layer?.title].filter(Boolean).join(' · ');

  const timeboxedTask = containedTaskLink(item);
  const object = {
    kind:
      item.kind === 'native_block' || item.kind === 'timebox'
        ? ('time_block' as const)
        : ('calendar_event' as const),
    id: item.id,
    organizationId: null,
    title: item.title,
  };
  const relationTarget = useRelationDropTarget({ target: object });

  return (
    <ObjectSurface
      object={object}
      surfaceId="calendar-item-card"
      onActivate={() => {
        onOpen(item.id);
      }}
    >
      <div
        ref={relationTarget.dropProps.ref}
        data-drop-state={relationTarget.dropState}
        style={{ viewTransitionName: calendarItemTransitionName(item.id) }}
        className={cn(
          DRAGGABLE,
          relationTarget.dropProps.className,
          relationTarget.isOver && 'ring-primary bg-primary-container/30 ring-2',
          surfaceToneColor('card'),
          'border-outline-variant hover:bg-surface-container relative flex h-full w-full items-start gap-2 overflow-hidden rounded-lg border pr-2 pl-3 transition-[opacity,background-color]',
          block ? 'py-2' : 'py-1.5',
        )}
      >
        <span
          aria-hidden="true"
          className="absolute inset-y-0 left-0 w-1"
          style={{ backgroundColor: color ?? 'var(--color-outline-variant)' }}
        />
        <button
          type="button"
          onClick={() => {
            onOpen(item.id);
          }}
          onMouseEnter={() => {
            onPrefetch?.(item.id);
          }}
          onFocus={() => {
            onPrefetch?.(item.id);
          }}
          className={cn(
            'focus-visible:ring-ring flex min-w-0 flex-1 rounded-sm text-left focus-visible:ring-2 focus-visible:outline-none',
            block ? 'flex-col gap-0.5' : 'flex-row items-start gap-2',
          )}
        >
          <Icon
            aria-hidden="true"
            className="text-on-surface-variant mt-0.5 shrink-0 [&_svg]:size-4"
            style={{ color: color ?? undefined }}
          />
          {block ? (
            <>
              <span className="text-on-surface text-title-small truncate">{item.title}</span>
              <span className="text-on-surface-variant text-body-small truncate tabular-nums">
                {time}
              </span>
              <span className="text-on-surface-variant text-body-medium mt-auto truncate">
                {metaLine}
              </span>
            </>
          ) : (
            <>
              <span className="text-on-surface-variant text-body-small w-14 shrink-0 pt-0.5 tabular-nums">
                {time}
              </span>
              <span className="text-on-surface text-title-small flex-1 truncate">{item.title}</span>
              <span className="text-on-surface-variant text-body-medium max-w-28 truncate">
                {metaLine}
              </span>
            </>
          )}
        </button>

        <CalendarItemActionSlot
          itemId={item.id}
          canEdit={canEdit}
          timeboxedTask={timeboxedTask}
          readOnlyLabel={readOnlyLabel}
          onDragHandlePointerDown={onDragHandlePointerDown}
        />

        {canEdit && block && onResizeHandlePointerDown ? (
          <button
            type="button"
            aria-label="Resize"
            title="Drag to resize"
            onPointerDown={(event) => {
              onResizeHandlePointerDown(item.id, event);
            }}
            className="hover:bg-primary/40 absolute inset-x-0 bottom-0 h-1.5 cursor-ns-resize touch-none"
          />
        ) : null}
        {relationTarget.isOver && relationTarget.effectLabel ? (
          <span className="bg-primary text-on-primary text-label-medium pointer-events-none absolute inset-x-2 top-1/2 z-40 -translate-y-1/2 rounded px-2 py-1 text-center">
            {relationTarget.effectLabel}
          </span>
        ) : null}
      </div>
    </ObjectSurface>
  );
}
