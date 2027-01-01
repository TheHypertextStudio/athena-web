'use client';

import * as React from 'react';

import { cn } from '../../lib/utils';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../primitives';
import { menuFocusRing, menuItemClass } from '../../primitives/menu-styles';

/**
 * Props for {@link MenuActionRow}.
 *
 * @remarks
 * The caller supplies the primary control through `renderPrimary`, which keeps routing concerns
 * outside the design-system package while the row retains ownership of its shared menu geometry.
 */
export interface MenuActionRowProps {
  readonly label: string;
  readonly leading?: React.ReactNode;
  readonly selected?: boolean;
  readonly renderPrimary: (children: React.ReactNode, className: string) => React.ReactNode;
  readonly actionLabel: string;
  readonly actionIcon: React.ReactNode;
  readonly onPrimarySelect?: () => void;
  readonly onAction: () => void;
  /**
   * Whether hovering or focusing the primary control shows its label in a tooltip. Default `true`,
   * which suits a row whose label truncates, such as a tab. A list wide enough to show its labels
   * turns it off, since a tooltip repeating the text beside it is a third floating surface.
   */
  readonly tooltip?: boolean;
}

/**
 * Render a menu row with a full-width primary control and a separate trailing action.
 *
 * @param props - The row content, state, render callback, and activation handlers.
 * @returns The composed menu row.
 */
export function MenuActionRow({
  label,
  leading,
  selected = false,
  renderPrimary,
  actionLabel,
  actionIcon,
  onPrimarySelect,
  onAction,
  tooltip = true,
}: MenuActionRowProps): React.JSX.Element {
  const [titleTooltipOpen, setTitleTooltipOpen] = React.useState(false);
  const [actionTooltipOpen, setActionTooltipOpen] = React.useState(false);
  const [actionInteracting, setActionInteracting] = React.useState(false);
  const primary = renderPrimary(
    <MenuActionRowContent leading={leading} label={label} />,
    cn(
      'flex h-full min-w-0 flex-1 items-center gap-3 rounded-corner-xs outline-none',
      menuFocusRing,
    ),
  );
  const tooltipTrigger = unwrapTooltipTrigger(primary);
  const titleTrigger =
    React.isValidElement(tooltipTrigger) && tooltipTrigger.type !== React.Fragment ? (
      tooltipTrigger
    ) : (
      <span data-menu-action-title-trigger="">{primary}</span>
    );

  return (
    <div
      role="listitem"
      aria-label={label}
      aria-current={selected ? 'true' : undefined}
      data-menu-action-row=""
      className={cn(
        menuItemClass('standard', { selected }),
        'group/menu-action-row coarse:h-11 coarse:py-0 h-8 py-0',
      )}
    >
      <MenuPrimarySlot
        label={label}
        tooltip={tooltip}
        open={tooltip && titleTooltipOpen && !actionInteracting}
        actionInteracting={actionInteracting}
        titleTrigger={titleTrigger}
        onOpenChange={(nextOpen) => {
          setTitleTooltipOpen(nextOpen && !actionInteracting);
          if (nextOpen) setActionTooltipOpen(false);
        }}
        onPointerLeave={() => {
          setTitleTooltipOpen(false);
        }}
        onPrimarySelect={onPrimarySelect}
      />
      <MenuTrailingAction
        actionLabel={actionLabel}
        actionIcon={actionIcon}
        open={actionTooltipOpen}
        onOpenChange={(nextOpen) => {
          setActionTooltipOpen(nextOpen);
          if (nextOpen) setTitleTooltipOpen(false);
        }}
        onInteractionStart={() => {
          setActionInteracting(true);
          setTitleTooltipOpen(false);
        }}
        onInteractionEnd={() => {
          setActionInteracting(false);
        }}
        onAction={onAction}
      />
    </div>
  );
}

interface MenuActionRowContentProps {
  readonly leading: React.ReactNode;
  readonly label: string;
}

interface MenuPrimarySlotProps {
  readonly label: string;
  readonly tooltip: boolean;
  readonly open: boolean;
  readonly actionInteracting: boolean;
  readonly titleTrigger: React.ReactElement;
  readonly onOpenChange: (nextOpen: boolean) => void;
  readonly onPointerLeave: () => void;
  readonly onPrimarySelect?: (() => void) | undefined;
}

interface MenuTrailingActionProps {
  readonly actionLabel: string;
  readonly actionIcon: React.ReactNode;
  readonly open: boolean;
  readonly onOpenChange: (nextOpen: boolean) => void;
  readonly onInteractionStart: () => void;
  readonly onInteractionEnd: () => void;
  readonly onAction: () => void;
}

/** Return a direct element from a transparent fragment when one is available for tooltip semantics. */
function unwrapTooltipTrigger(node: React.ReactNode): React.ReactNode {
  if (!React.isValidElement(node) || node.type !== React.Fragment) return node;
  const fragment = node as React.ReactElement<{ children?: React.ReactNode }>;
  const children = React.Children.toArray(fragment.props.children);
  return children.length === 1 ? unwrapTooltipTrigger(children[0]) : node;
}

function MenuActionRowContent({ leading, label }: MenuActionRowContentProps): React.JSX.Element {
  return (
    <>
      {leading ? (
        <span
          aria-hidden="true"
          className="flex size-[18px] shrink-0 items-center justify-center opacity-70 [&_svg]:size-[18px]!"
        >
          {leading}
        </span>
      ) : null}
      <span className="min-w-0 flex-1 truncate">{label}</span>
    </>
  );
}

function MenuPrimarySlot({
  label,
  tooltip,
  open,
  actionInteracting,
  titleTrigger,
  onOpenChange,
  onPointerLeave,
  onPrimarySelect,
}: MenuPrimarySlotProps): React.JSX.Element {
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <span
        data-menu-action-primary=""
        className="flex h-full min-w-0 flex-1 pr-10"
        onPointerLeave={onPointerLeave}
        onMouseLeave={onPointerLeave}
      >
        <TooltipTrigger
          asChild
          onClick={() => {
            onPrimarySelect?.();
          }}
        >
          {titleTrigger}
        </TooltipTrigger>
      </span>
      {actionInteracting || !tooltip ? null : <TooltipContent>{label}</TooltipContent>}
    </Tooltip>
  );
}

function MenuTrailingAction({
  actionLabel,
  actionIcon,
  open,
  onOpenChange,
  onInteractionStart,
  onInteractionEnd,
  onAction,
}: MenuTrailingActionProps): React.JSX.Element {
  return (
    <Tooltip open={open} onOpenChange={onOpenChange}>
      <TooltipTrigger asChild>
        <button
          type="button"
          aria-label={actionLabel}
          onPointerEnter={onInteractionStart}
          onMouseEnter={onInteractionStart}
          onPointerLeave={onInteractionEnd}
          onMouseLeave={onInteractionEnd}
          onFocus={onInteractionStart}
          onBlur={onInteractionEnd}
          onClick={(event) => {
            event.preventDefault();
            event.stopPropagation();
            onAction();
          }}
          className={cn(
            'group/action',
            'absolute top-1/2 right-[9px] z-10 flex size-8 -translate-y-1/2 items-center justify-center rounded-full',
              'coarse:right-[5px] coarse:size-10',
            'pointer-events-none opacity-0 transition-opacity motion-reduce:transition-none',
            'group-hover/menu-action-row:pointer-events-auto group-hover/menu-action-row:opacity-100',
            'group-focus-within/menu-action-row:pointer-events-auto group-focus-within/menu-action-row:opacity-100',
            'coarse:pointer-events-auto coarse:opacity-100',
            menuFocusRing,
          )}
        >
          <span
            data-menu-action-layer=""
            className={cn(
              'flex size-7 items-center justify-center rounded-full [&_svg]:size-4!',
              'group-hover/action:bg-on-surface/8 group-focus-visible/action:bg-on-surface/10 group-active/action:bg-on-surface/10',
            )}
          >
            {actionIcon}
          </span>
        </button>
      </TooltipTrigger>
      <TooltipContent>{actionLabel}</TooltipContent>
    </Tooltip>
  );
}
