'use client';

/**
 * `@docket/ui` — the shared compact trigger for every inline property picker.
 *
 * @remarks
 * The single calm affordance the directive calls for: a low-chrome button that shows the
 * current value (a leading glyph/avatar + label) when the property is set, and a muted
 * "Set <field>" prompt — never a dead "Not set" — when it is empty. It is the trigger for
 * BOTH the detail property rows and the create composer's inline picker strip, so the same
 * control reads identically everywhere.
 *
 * It renders as a borderless `ghost`-weight button by default (so a column of rows reads as
 * quiet, clickable text rather than a wall of boxed inputs); pass `variant="secondary"` for the
 * boxed look the create composers use in their picker strip. When `readOnly` (the actor lacks
 * edit capability) it renders the same content as plain, non-interactive text so the panel
 * still reads as complete without offering an affordance that would fail.
 */
import * as React from 'react';

import { Plus } from '../../icons';
import { cn } from '../../lib/utils';
import {
  Button,
  type ControlSize,
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from '../../primitives';

/** Props for {@link PropertyTrigger}. */
export interface PropertyTriggerProps {
  /**
   * Leading glyph shown before the label, in EITHER state: the value's own icon once set (an
   * avatar, a colored swatch, an entity glyph), or the field's semantic icon while still empty
   * (e.g. a calendar for a date, a person for an assignee) so a row communicates *what it sets*
   * before it has a value. Falls back to a bare {@link Plus} when empty and no icon is given.
   */
  icon?: React.ReactNode | undefined;
  /** The current value's label, or `null`/`undefined` when the property is unset. */
  label?: React.ReactNode | undefined;
  /** The calm empty prompt shown when `label` is absent (e.g. "Set lead", "Add project"). */
  placeholder: string;
  /** Hide the leading icon on the empty prompt entirely, including the {@link Plus} fallback. */
  hidePlaceholderIcon?: boolean | undefined;
  /** Accessible label for the trigger (e.g. "Lead — currently Ada Lovelace"). */
  ariaLabel?: string | undefined;
  /** Disable the trigger (e.g. while a mutation is in flight). */
  disabled?: boolean | undefined;
  /**
   * Render the value as plain, non-interactive text instead of a button.
   *
   * @remarks
   * Used when the actor lacks edit capability: the row still shows its value (or a muted
   * em-dash when unset) so the panel reads as complete, but offers no clickable affordance.
   */
  readOnly?: boolean | undefined;
  /** Trigger weight: `ghost` (quiet, for panel rows) or `secondary` (tonal, for composers). */
  variant?: 'ghost' | 'secondary' | undefined;
  /**
   * Size the trigger on the shared control scale, matching the buttons beside it (e.g. inside an
   * `xl` `ControlGroup`). Omit for the compact property-row trigger.
   */
  controlSize?: ControlSize | undefined;
  /** Extra classes merged onto the trigger. */
  className?: string | undefined;
  /**
   * Mark the trigger invalid.
   *
   * @remarks
   * A picker can be the subject of a host's validation message (a calendar item whose window
   * closes before it opens, say), and the person needs the offending control marked — not just
   * a sentence somewhere on the form. Rendered straight onto the button, alongside
   * {@link PropertyTriggerProps.'aria-describedby'} pointing at that message.
   */
  'aria-invalid'?: boolean | undefined;
  /** Id of the element carrying the host's validation message for this control. */
  'aria-describedby'?: string | undefined;
}

/**
 * The compact picker trigger.
 *
 * @remarks
 * Forwards its ref so it can be the `asChild` child of a Radix `DropdownMenuTrigger` /
 * `PopoverTrigger`. The picker shells pass their menu props through; this component only
 * renders the visible affordance.
 *
 * @example
 * ```tsx
 * <PopoverTrigger asChild>
 *   <PropertyTrigger icon={<ActorAvatar … />} label="Ada" placeholder="Set lead" />
 * </PopoverTrigger>
 * ```
 */
export const PropertyTrigger = React.forwardRef<HTMLButtonElement, PropertyTriggerProps>(
  function PropertyTrigger(
    {
      icon,
      label,
      placeholder,
      hidePlaceholderIcon,
      ariaLabel,
      disabled,
      readOnly,
      variant = 'ghost',
      controlSize,
      className,
      ...rest
    },
    ref,
  ): React.JSX.Element {
    const hasValue = label !== null && label !== undefined && label !== '';

    if (readOnly) {
      if (!hasValue) return <ReadOnlyEmptyValue ariaLabel={ariaLabel} className={className} />;
      return (
        <span
          className={cn(
            'text-on-surface text-body-medium inline-flex min-w-0 items-center gap-2',
            className,
          )}
        >
          <PropertyValueContent icon={icon} label={label} />
        </span>
      );
    }

    return (
      <Button
        ref={ref}
        type="button"
        variant={variant}
        {...triggerSize(controlSize)}
        disabled={disabled}
        aria-label={ariaLabel}
        className={triggerClassName(controlSize, hasValue, className)}
        {...rest}
      >
        {hasValue ? (
          <PropertyValueContent icon={icon} label={label} />
        ) : (
          <PropertyPlaceholderContent
            icon={icon}
            placeholder={placeholder}
            hidePlaceholderIcon={hidePlaceholderIcon}
          />
        )}
      </Button>
    );
  },
);

interface PropertyValueContentProps {
  readonly icon: React.ReactNode | undefined;
  readonly label: React.ReactNode;
}

interface PropertyPlaceholderContentProps {
  readonly icon: React.ReactNode | undefined;
  readonly placeholder: string;
  readonly hidePlaceholderIcon: boolean | undefined;
}

interface ReadOnlyEmptyValueProps {
  readonly ariaLabel: string | undefined;
  readonly className: string | undefined;
}

/** The button's size: the compact legacy step, or the control step a host asked for. */
function triggerSize(
  controlSize: ControlSize | undefined,
): { readonly size: 'sm' } | { readonly controlSize: ControlSize } {
  return controlSize === undefined ? { size: 'sm' } : { controlSize };
}

/**
 * The button's classes.
 *
 * @remarks
 * A compact row trigger uses `body-medium`, not the button's own `label-large`, because it shows a
 * property's value, prose the reader takes in rather than a name they scan for. On the control
 * scale the button's own step sets height, padding, and type.
 */
function triggerClassName(
  controlSize: ControlSize | undefined,
  hasValue: boolean,
  className: string | undefined,
): string {
  return cn(
    controlSize === undefined
      ? 'text-body-medium h-auto max-w-full justify-start gap-2 px-2 py-1.5'
      : 'max-w-full justify-start',
    hasValue ? 'text-on-surface' : 'text-on-surface-variant',
    className,
  );
}

function PropertyValueContent({ icon, label }: PropertyValueContentProps): React.JSX.Element {
  return (
    <>
      {icon ? (
        <span aria-hidden="true" className="flex shrink-0 items-center">
          {icon}
        </span>
      ) : null}
      <span className="truncate">{label}</span>
    </>
  );
}

function PropertyPlaceholderContent({
  icon,
  placeholder,
  hidePlaceholderIcon,
}: PropertyPlaceholderContentProps): React.JSX.Element {
  const leading = hidePlaceholderIcon
    ? null
    : (icon ?? <Plus aria-hidden="true" className="size-4 shrink-0 opacity-70" />);
  return <PropertyValueContent icon={leading} label={placeholder} />;
}

/**
 * The muted em-dash a read-only field shows when it has no value.
 *
 * @remarks
 * A bare dash is label-less, so with an `ariaLabel` it gets a hover tooltip naming the field;
 * otherwise the row reads as an inscrutable dash. A read-only value is not a control, so it stays
 * out of the tab order, and the labelled image role names it for screen readers instead.
 */
function ReadOnlyEmptyValue({ ariaLabel, className }: ReadOnlyEmptyValueProps): React.JSX.Element {
  if (!ariaLabel) {
    return (
      <span
        className={cn(
          'text-on-surface-variant text-body-medium inline-flex items-center',
          className,
        )}
      >
        <span aria-hidden="true">—</span>
      </span>
    );
  }
  // Self-contained provider so the tooltip works whether or not the consuming surface has
  // already mounted one (nesting Radix tooltip providers is safe).
  return (
    <TooltipProvider delayDuration={300}>
      <Tooltip>
        <TooltipTrigger asChild>
          <span
            role="img"
            aria-label={ariaLabel}
            className={cn(
              'text-on-surface-variant text-body-medium inline-flex items-center rounded-md',
              className,
            )}
          >
            <span aria-hidden="true">—</span>
          </span>
        </TooltipTrigger>
        <TooltipContent>{ariaLabel}</TooltipContent>
      </Tooltip>
    </TooltipProvider>
  );
}
