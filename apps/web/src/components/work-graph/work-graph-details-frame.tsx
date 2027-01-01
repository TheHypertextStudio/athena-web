'use client';

/** The frame around the details of what is selected: its name, a way out, the details and the actions. */
import { ChevronDown, X } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { Button } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

import { ScrollFade } from './work-graph-fade';
import { useSheetShrink } from './work-graph-panel';

/** Props for {@link WorkGraphDetailsFrame}. */
export interface WorkGraphDetailsFrameProps {
  readonly title: string;
  readonly closeLabel: string;
  readonly onClose: () => void;
  /** Whether this is the sheet at the bottom of a phone, where the name is larger. */
  readonly sheet: boolean;
  readonly children: ReactNode;
  /** What stays in reach under the details, however long they are. */
  readonly actions: ReactNode;
}

/**
 * Lay out the details. Everything starts at the same left edge, 16 pixels in, and groups are 16
 * pixels apart.
 */
export function WorkGraphDetailsFrame({
  title,
  closeLabel,
  onClose,
  sheet,
  children,
  actions,
}: WorkGraphDetailsFrameProps): JSX.Element {
  const shrink = useSheetShrink();
  const close = (
    <Button type="button" variant="ghost" iconOnly aria-label={closeLabel} onClick={onClose}>
      <X aria-hidden="true" />
    </Button>
  );
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      {shrink === null ? null : (
        <div className="flex h-16 shrink-0 items-center justify-between px-2">
          <Button
            type="button"
            variant="ghost"
            iconOnly
            aria-label="Shrink details"
            onClick={shrink}
          >
            <ChevronDown aria-hidden="true" />
          </Button>
          {close}
        </div>
      )}
      <div className={cn('flex shrink-0 items-start gap-2 pr-2 pl-4', !sheet && 'pt-2')}>
        <h2
          className={cn(
            'text-on-surface min-w-0 flex-1 pt-1.5 text-pretty break-words',
            sheet ? 'text-title-large-emphasized line-clamp-5' : 'text-title-medium',
          )}
        >
          {title}
        </h2>
        {shrink === null ? close : null}
      </div>
      <ScrollFade axis="y" className="min-h-0 flex-1">
        <div className="flex flex-col gap-4 px-4 pt-2 pb-4">{children}</div>
      </ScrollFade>
      {actions === null ? null : (
        <div className="flex shrink-0 items-center justify-end gap-2 px-4 pb-4">{actions}</div>
      )}
    </div>
  );
}
