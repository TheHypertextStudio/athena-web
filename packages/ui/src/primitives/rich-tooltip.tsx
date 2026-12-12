'use client';

/**
 * `@docket/ui` — the MD3 rich tooltip: a short explanation with an optional subhead and a link.
 *
 * @remarks
 * Material 3's rich tooltip is the persistent kind: it opens on tap or click, stays while the
 * person reads it, and may carry one action, such as a link to a help article. That makes it
 * interactive, which a plain {@link Tooltip} is not allowed to be, so this composes a Radix
 * popover instead. The trigger is a small info button beside whatever it explains, named by
 * `label` for assistive technology. Escape, an outside click, or the trigger again closes it.
 *
 * Use it to keep supporting text short: the field says what to enter; the tooltip says what it
 * means; the action goes deeper.
 */
import * as PopoverPrimitive from '@radix-ui/react-popover';
import type { JSX, ReactNode } from 'react';

import { Info } from '../icons';
import { cn } from '../lib/utils';
import { Button } from './button';
import { focusRing } from './focus';
import { OVERLAY_COLLISION_PADDING } from './overlay-inset';

/** The one action a rich tooltip may carry: a link, usually to a help article. */
export interface RichTooltipAction {
  /** The link text, such as `Learn more`. */
  readonly label: string;
  /** Where it goes. External links open in a new tab. */
  readonly href: string;
}

/** Props for {@link RichTooltip}. */
export interface RichTooltipProps {
  /** The trigger's accessible name, such as `About ATProto accounts`. */
  readonly label: string;
  /** An optional title line. */
  readonly subhead?: string;
  /** The explanation: a sentence or two. */
  readonly children: ReactNode;
  /** An optional link under the explanation. */
  readonly action?: RichTooltipAction;
}

/**
 * An info button that opens an MD3 rich tooltip.
 *
 * @param props - See {@link RichTooltipProps}.
 * @returns The trigger; the tooltip renders in a portal while open.
 */
export function RichTooltip({ label, subhead, children, action }: RichTooltipProps): JSX.Element {
  const external = action ? /^https?:\/\//.test(action.href) : false;
  return (
    <PopoverPrimitive.Root>
      <PopoverPrimitive.Trigger asChild>
        <Button
          type="button"
          variant="ghost"
          controlSize="xs"
          iconOnly
          aria-label={label}
          className="text-on-surface-variant -my-1 align-middle"
        >
          <Info aria-hidden="true" className="size-4" />
        </Button>
      </PopoverPrimitive.Trigger>
      <PopoverPrimitive.Portal>
        <PopoverPrimitive.Content
          side="top"
          align="start"
          sideOffset={4}
          collisionPadding={OVERLAY_COLLISION_PADDING}
          aria-label={subhead ?? label}
          data-surface-tone="floating"
          className={cn(
            'bg-surface-container text-on-surface shadow-level2 rounded-corner-md z-(--z-popover) flex w-max max-w-[min(20rem,calc(100vw-1.5rem))] flex-col gap-1 px-4 pt-3 pb-2 outline-none',
            'data-[state=open]:animate-in data-[state=closed]:animate-out data-[state=closed]:fade-out-0 data-[state=open]:fade-in-0 data-[state=closed]:zoom-out-95 data-[state=open]:zoom-in-95 origin-[var(--radix-popover-content-transform-origin)]',
          )}
        >
          {subhead ? <p className="text-title-small text-on-surface">{subhead}</p> : null}
          <div className="text-body-medium text-on-surface-variant">{children}</div>
          {action ? (
            <div className="-ml-3 pt-1">
              <a
                href={action.href}
                {...(external ? { target: '_blank', rel: 'noreferrer' } : {})}
                className={cn(
                  'text-primary text-label-large hover:bg-primary/8 inline-flex h-10 items-center rounded-full px-3',
                  focusRing,
                )}
              >
                {action.label}
              </a>
            </div>
          ) : null}
        </PopoverPrimitive.Content>
      </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
  );
}
