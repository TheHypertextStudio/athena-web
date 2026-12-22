'use client';

/**
 * `@docket/ui` — the canonical, customizable entity list-row primitive.
 *
 * @remarks
 * Docket's workhorse surface is the dense, scannable *row*, not a card grid (see the
 * design-system spec §5.1). {@link EntityListRow} is the composable row every entity list
 * (Projects, Programs, Teams, Cycles, …) renders, so tasks and entities share one row
 * vocabulary: a leading glyph/avatar/ring, a title that flexes and truncates, an optional
 * subtitle, a flexible band of inline metadata, and a trailing slot whose contents can be
 * revealed on hover.
 *
 * It deliberately mirrors {@link ListRow}'s MD3 surface treatment — the hairline
 * `border-outline-variant` divider, `hover:bg-surface-container-high`, the
 * `bg-surface-container-highest` active tone, the `bg-secondary-container` selected tone, and
 * the inset `focus-visible` ring —
 * so a virtualized {@link ListView} of tasks and a plain list of entities read as the same
 * component family. Density follows the shared row rhythm (`min-h-9`, `px-3`, `py-1.5`, `gap-2`).
 *
 * The row is polymorphic over its activation affordance: pass `href` to render a real
 * `<a>` (keyboard-operable, right-clickable, prefetchable by a router `Link` slot), or omit
 * it to render a `<button>` that calls `onActivate`. Either way the whole row is one focusable
 * target with a visible focus ring, and the trailing actions stay clickable without triggering
 * the row (their own `stopPropagation`/`preventDefault` is the caller's responsibility).
 *
 * Callers choose which metadata to surface — every slot is optional — which is what makes the
 * row *customizable* per entity without a bespoke component each time.
 */
import * as React from 'react';

import { cn } from '../../lib/utils';
import { focusRingInset } from '../../primitives/focus';

import { EntityListToneContext } from './entity-list-row-slots';
import type {
  EntityListProps,
  EntityListTone,
  RowMetaProps,
  RowProgressProps,
} from './entity-list-row-slots';
export { EntityList, EntityListToneContext, RowMeta, RowProgress } from './entity-list-row-slots';
export type { EntityListProps, EntityListTone, RowMetaProps, RowProgressProps };

/** Props for {@link EntityListRow}. */
export interface EntityListRowProps {
  /**
   * The leading slot: a status glyph, type icon, avatar, or progress ring. Fixed-width and
   * vertically centered; omit for a flush title.
   */
  leading?: React.ReactNode;
  /**
   * The primary line. A plain string is rendered as a truncating, single-line title; pass a
   * node to fully control the title row (e.g. a key chip beside the name).
   */
  title: React.ReactNode;
  /**
   * An optional secondary line beneath the title (e.g. a date window or description),
   * rendered muted and truncated. Omit to keep the row single-line.
   */
  subtitle?: React.ReactNode;
  /**
   * Inline metadata shown in the flexible band after the title: chips, lead avatars, dates,
   * counts, or a thin progress bar. Each entry is wrapped so callers pass raw nodes; the band
   * is hidden entirely when empty. Order is preserved.
   */
  meta?: React.ReactNode;
  /**
   * Let the subtitle wrap to two lines instead of truncating to one, or pass `'all'` to show every
   * line of the title and the subtitle.
   *
   * @remarks
   * Off by default, which is the right shape when a subtitle is supporting metadata. Turn it on when
   * the subtitle IS the row's content — a narrated sentence truncated to one line at `text-xs` says
   * almost nothing, which defeats the row entirely. Use `'all'` when the person decides from the
   * row, such as an agent's note on work it handed back or an item they are about to import:
   * nothing they decide from ends in an ellipsis.
   */
  wrap?: boolean | 'all';
  /**
   * Draw the row one level in, as a child of the row above it. Its leading glyph then lines up
   * with the parent's title when both lead with an inline `DecorativeIcon`, the standard row
   * glyph. One level only: deeper indents waste a phone's width.
   */
  nested?: boolean;
  /**
   * The trailing slot, pinned to the row's end: a status badge, secondary count, or actions.
   * Combine with {@link EntityListRowProps.revealTrailingOnHover} to reveal hover actions.
   */
  trailing?: React.ReactNode;
  /**
   * When set, render an `<a href>` instead of a `<button>` so the row is a real link
   * (right-clickable, openable in a new tab). `onActivate` still fires on plain activation.
   */
  href?: string;
  /**
   * Render via a custom element — typically a router `Link`. Receives the same `className`,
   * `href`, and activation handlers; use with {@link EntityListRowProps.href}.
   *
   * @remarks
   * The row cannot apply props to an element it does not create, so a `render` slot must forward
   * everything it is handed. Spreading the whole object (`{...props}`) is the safe form.
   */
  render?: (props: EntityRowRenderProps) => React.ReactNode;
  /** Activate (open) the row — fired on click and Enter. */
  onActivate?: () => void;
  /**
   * Whether the row is interactive. Defaults to `true` — the row renders a focusable
   * `<button>`/`<a>` that opens its target. Set `false` for a presentational row that has no
   * destination yet.
   */
  interactive?: boolean;
  /** Whether the row is the active (keyboard-focused) row in a roving-tabindex list. */
  active?: boolean;
  /** Whether the row is selected. */
  selected?: boolean;
  /** Tab index for roving-tabindex keyboard navigation; defaults to `0` (standalone lists). */
  tabIndex?: number;
  /**
   * Reveal the trailing slot only on row hover / focus-within (Linear-style row actions).
   * Defaults to `false` (trailing content is always visible).
   */
  revealTrailingOnHover?: boolean;
  /** Accessible label for the row when the title alone is not descriptive. */
  'aria-label'?: string;
  /** Extra classes merged onto the row element. */
  className?: string;
}

/** The props an {@link EntityListRowProps.render} slot receives. */
export interface EntityRowRenderProps {
  className: string;
  /**
   * The row's destination, present only for a row that has one.
   *
   * @remarks
   * Absent rather than `undefined` when the row is a button, so the whole object spreads into a
   * router `Link` under `exactOptionalPropertyTypes`. A slot that sets optional keys to explicit
   * `undefined` cannot be forwarded wholesale, which is what the doc above asks callers to do — so
   * every consumer had to hand-strip them first.
   */
  href?: string;
  onClick: () => void;
  onKeyDown: (event: React.KeyboardEvent) => void;
  tabIndex: number;
  'aria-current'?: 'true';
  children: React.ReactNode;
}

/**
 * Build the render slot's payload, omitting the keys that have no value.
 *
 * @remarks
 * Absent rather than explicitly `undefined`, so the whole object spreads into a router `Link` under
 * `exactOptionalPropertyTypes` — which is what the slot's contract asks callers to do. Kept out of
 * the component body so the omissions do not count against its complexity budget.
 *
 * @param parts - The row's resolved link state.
 * @returns the payload handed to {@link EntityListRowProps.render}.
 */
function rowRenderProps(parts: {
  readonly className: string;
  readonly href: string | undefined;
  readonly onClick: () => void;
  readonly onKeyDown: (event: React.KeyboardEvent) => void;
  readonly tabIndex: number;
  readonly ariaCurrent: 'true' | undefined;
  readonly children: React.ReactNode;
}): EntityRowRenderProps {
  const { href, ariaCurrent, ...rest } = parts;
  return {
    ...rest,
    ...(href === undefined ? {} : { href }),
    ...(ariaCurrent === undefined ? {} : { 'aria-current': ariaCurrent }),
  };
}

const ROW_BASE =
  '@container/row group/row relative flex min-h-(--row-h) w-full items-center gap-2 px-3 py-(--row-py) text-left text-body-medium';

/** Separation per tone: a rounded row that separates by the surface step, never a hairline. */
const ROW_TONE: Record<EntityListTone, string> = {
  tonal: 'rounded-lg',
};

const ROW_INTERACTIVE = cn(
  'cursor-pointer transition-colors outline-none hover:bg-surface-container-high focus-visible:bg-surface-container-high',
  focusRingInset,
);

/** The title's classes for one {@link EntityListRowProps.wrap} setting: only `'all'` wraps it. */
function titleClass(wrap: EntityListRowProps['wrap']): string {
  return cn(
    'text-on-surface text-title-medium flex min-w-0 items-center gap-2',
    wrap === 'all' ? 'break-words' : 'truncate',
  );
}

/** The states a row's own classes depend on. */
interface RowClassState {
  readonly tone: EntityListTone;
  readonly interactive: boolean;
  readonly nested: boolean;
  readonly selected: boolean;
  readonly active: boolean;
  readonly className: string | undefined;
}

/** The row element's classes for its tone, nesting and state. */
function rowClass({
  tone,
  interactive,
  nested,
  selected,
  active,
  className,
}: RowClassState): string {
  return cn(
    ROW_BASE,
    ROW_TONE[tone],
    interactive && ROW_INTERACTIVE,
    // The inline glyph gutter (w-8) plus the row gap (gap-2), so a child's glyph sits under its
    // parent's title.
    nested && 'ps-13',
    // Explicit selection takes the indigo tonal fill; the roving keyboard cursor stays neutral.
    selected && 'bg-secondary-container',
    active && !selected && 'bg-surface-container-highest',
    className,
  );
}

/** The subtitle's classes for one {@link EntityListRowProps.wrap} setting. */
function subtitleClass(wrap: EntityListRowProps['wrap']): string {
  const base = 'text-on-surface-variant text-body-medium min-w-0';
  if (wrap === 'all') return `${base} break-words`;
  return wrap ? `${base} line-clamp-2 break-words` : `${base} truncate`;
}

/**
 * The canonical, customizable entity list row.
 *
 * @remarks
 * Composes the leading / title / subtitle / meta / trailing slots into one dense, keyboard-
 * operable row. Renders a `<button>` by default, an `<a>` when `href` is set, or a fully
 * custom element via `render` (e.g. a Next.js `Link`); pass `interactive={false}` for an inert
 * presentational `<div>` row. Selection adopts the MD3 `bg-secondary-container` tone while the
 * active (keyboard-focused) state uses `bg-surface-container-highest`, matching {@link ListRow}.
 *
 * @example
 * ```tsx
 * <EntityListRow
 *   leading={<StatusIcon type="started" />}
 *   title="Billing revamp"
 *   meta={<><RowMeta><ActorAvatar kind="human" name="Ada" size={18} /> Ada</RowMeta></>}
 *   trailing={<Badge>Active</Badge>}
 *   onActivate={() => open(project.id)}
 * />
 * ```
 */
export function EntityListRow({
  leading,
  title,
  subtitle,
  meta,
  wrap = false,
  nested = false,
  trailing,
  href,
  render,
  onActivate,
  interactive = true,
  active = false,
  selected = false,
  tabIndex = 0,
  revealTrailingOnHover = false,
  'aria-label': ariaLabel,
  className,
}: EntityListRowProps): React.JSX.Element {
  const tone = React.useContext(EntityListToneContext);

  const handleClick = React.useCallback(() => {
    onActivate?.();
  }, [onActivate]);

  const handleKeyDown = React.useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Enter') {
        if (href === undefined) {
          event.preventDefault();
          onActivate?.();
        }
      }
    },
    [href, onActivate],
  );

  const rowClassName = rowClass({ tone, interactive, nested, selected, active, className });

  const body = (
    <>
      {/* The glyph and the text center in the row as one group. Alone, the glyph stayed at the top
          of a row that a 32px control made taller than its title, and sat above the text. */}
      <span className="flex min-w-0 flex-1 items-center gap-2">
        {leading !== undefined && leading !== null ? (
          // The slot is one title line tall (title-medium's 24px line box), so a glyph sits on the
          // first line's centre whether the title wraps, carries a subtitle, or is a taller field.
          <span className="flex min-h-6 shrink-0 items-center self-start">{leading}</span>
        ) : null}
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className={titleClass(wrap)}>{title}</span>
          {subtitle !== undefined && subtitle !== null ? (
            <span className={subtitleClass(wrap)}>{subtitle}</span>
          ) : null}
        </span>
      </span>
      {meta !== undefined && meta !== null ? (
        <span
          className={cn(
            'text-on-surface-variant text-body-medium hidden shrink-0 items-center gap-x-4 gap-y-1 @md/row:flex',
            wrap === 'all' && 'min-h-6 self-start',
          )}
        >
          {meta}
        </span>
      ) : null}
      {trailing !== undefined && trailing !== null ? (
        <span
          className={cn(
            'flex shrink-0 items-center gap-2',
            // A row shown in full can be many lines tall, so its controls stay beside the title. The
            // negative margin centres a 32px control on the title's 24px line.
            wrap === 'all' && '-my-1 self-start',
            revealTrailingOnHover &&
              'opacity-0 transition-opacity group-focus-within/row:opacity-100 group-hover/row:opacity-100',
          )}
        >
          {trailing}
        </span>
      ) : null}
    </>
  );

  const ariaCurrent: 'true' | undefined = active ? 'true' : undefined;

  if (!interactive) {
    return (
      <div aria-label={ariaLabel} className={rowClassName}>
        {body}
      </div>
    );
  }

  if (render) {
    return (
      <>
        {render(
          rowRenderProps({
            className: rowClassName,
            href,
            onClick: handleClick,
            onKeyDown: handleKeyDown,
            tabIndex,
            ariaCurrent,
            children: body,
          }),
        )}
      </>
    );
  }

  if (href !== undefined) {
    return (
      <a
        href={href}
        aria-label={ariaLabel}
        aria-current={ariaCurrent}
        data-active={active ? '' : undefined}
        data-selected={selected ? '' : undefined}
        tabIndex={tabIndex}
        onClick={handleClick}
        onKeyDown={handleKeyDown}
        className={rowClassName}
      >
        {body}
      </a>
    );
  }

  return (
    <button
      type="button"
      aria-label={ariaLabel}
      aria-pressed={selected || undefined}
      data-active={active ? '' : undefined}
      data-selected={selected ? '' : undefined}
      tabIndex={tabIndex}
      onClick={handleClick}
      onKeyDown={handleKeyDown}
      className={rowClassName}
    >
      {body}
    </button>
  );
}
