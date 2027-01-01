'use client';

/**
 * `@docket/ui` — the design-system switch.
 *
 * @remarks
 * The one switch in Docket, in one size. A switch changes a setting at once, so it reports the next
 * checked state from a button with native keyboard behavior and explicit switch semantics. The
 * track is 16px tall to sit beside a line of text; an invisible area around it keeps the target
 * 24px with a pointer and 44px on touch. Do not draw another switch: the app's lint rules refuse a
 * hand-built `role="switch"`.
 */
import type * as React from 'react';

import { cn } from '../lib/utils';
import { focusRing } from './focus';

/** Props for {@link Switch}. */
export interface SwitchProps extends Omit<React.ComponentProps<'button'>, 'onChange' | 'role'> {
  /** Whether the setting is active. */
  readonly checked: boolean;
  /** Reports the state requested by the user. */
  readonly onCheckedChange?: (checked: boolean) => void;
}

/** A token-styled MD3 switch with explicit accessible state. */
export function Switch({
  checked,
  className,
  disabled,
  onCheckedChange,
  onClick,
  ...props
}: SwitchProps): React.JSX.Element {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      className={cn(
        'bg-outline relative inline-flex h-4 w-7 shrink-0 items-center rounded-full p-0.5 transition-colors',
        'coarse:after:-inset-x-2 coarse:after:-inset-y-3.5 after:absolute after:-inset-1',
        checked && 'bg-primary justify-end',
        'disabled:cursor-not-allowed disabled:opacity-38',
        focusRing,
        className,
      )}
      onClick={(event) => {
        onClick?.(event);
        if (!event.defaultPrevented) onCheckedChange?.(!checked);
      }}
      {...props}
    >
      <span
        aria-hidden="true"
        className={cn(
          'bg-surface block size-3 rounded-full transition-colors',
          checked && 'bg-on-primary',
        )}
      />
    </button>
  );
}
