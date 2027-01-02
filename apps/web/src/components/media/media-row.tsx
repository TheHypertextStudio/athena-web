'use client';

/** The card around a picture, a player, a file, or a page elsewhere. */
import type { LucideIcon } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { focusRing, Surface } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useCallback } from 'react';

import { MediaFacts } from './media-facts';

/** Props for {@link MediaRow}. */
export interface MediaRowProps {
  /** What assistive technology calls the row, when its title alone is not enough. */
  readonly label?: string | undefined;
  readonly icon: LucideIcon;
  readonly title: string;
  /** One short line under the title: a type and size, or a provider. */
  readonly facts: readonly string[];
  /** What pressing the title does, when it does anything. */
  readonly onOpen: (() => void) | null;
  /** Icon buttons at the end of the row. */
  readonly actions: ReactNode;
  /** What shows or plays it, beneath the header. */
  readonly children?: ReactNode;
}

/**
 * The card for media with a header: an icon, name, details and actions, then whatever shows or plays
 * the media. Audio uses {@link MediaShell} directly, because play stands where the icon would.
 *
 * @remarks
 * Only what is under the header differs between a picture, a video, a file and a page from
 * elsewhere. The card has one outline at every width and is never put inside another. Each action is an icon
 * button, so the name keeps the width.
 */
export function MediaRow(props: MediaRowProps): JSX.Element {
  const { icon: Icon, title, facts, onOpen } = props;
  const layout = 'flex min-w-0 flex-1 items-center gap-2.5 text-left';
  const identity = (
    <>
      <Icon aria-hidden className="text-on-surface-variant size-5 shrink-0" />
      <span className="min-w-0">
        <span className="text-on-surface text-title-small block wrap-anywhere">{title}</span>
        <span className="text-on-surface-variant text-label-medium block tabular-nums">
          <MediaFacts facts={facts} />
        </span>
      </span>
    </>
  );
  return (
    <MediaShell label={props.label}>
      <div className="flex min-w-0 items-center gap-1">
        {onOpen ? (
          // A button beside this says what it does, so this one stays out of the tab order.
          <button type="button" tabIndex={-1} onClick={onOpen} className={cn(layout, focusRing)}>
            {identity}
          </button>
        ) : (
          <div className={layout}>{identity}</div>
        )}
        <div className="flex shrink-0 items-center gap-1">{props.actions}</div>
      </div>
      {props.children ? (
        // The picture or player runs to both edges, with one line between it and the name.
        <div className="border-outline-variant -mx-2 -mb-2 border-t">{props.children}</div>
      ) : null}
    </MediaShell>
  );
}

/** Props for {@link MediaShell}. */
export interface MediaShellProps {
  /** What assistive technology calls the card, when its title alone is not enough. */
  readonly label?: string | undefined;
  readonly children: ReactNode;
}

/** The outline every media card shares, which also keeps presses on its controls to itself. */
export function MediaShell({ label, children }: MediaShellProps): JSX.Element {
  const pressable = usePressWithoutEditing();
  return (
    <Surface
      {...(label ? { as: 'section', 'aria-label': label } : {})}
      tone="card"
      shape="small"
      pad="tight"
      className="border-outline-variant flex min-w-0 flex-col gap-2 overflow-hidden border"
    >
      <div ref={pressable} className="contents">
        {children}
      </div>
    </Surface>
  );
}

/**
 * Keep a pointer press on a card's buttons from reaching an editor around the card.
 *
 * @remarks
 * A press would otherwise focus the editor, which shows the selected block's empty caption and moves
 * the button out from under the pointer before the click lands. The listener is a native one because
 * the editor listens on its own element, which a React handler runs after.
 */
function usePressWithoutEditing(): (element: HTMLElement | null) => (() => void) | undefined {
  return useCallback((element: HTMLElement | null) => {
    if (!element) return undefined;
    const press = (event: MouseEvent): void => {
      if (!(event.target instanceof Element) || !event.target.closest('button, a')) return;
      event.preventDefault();
      event.stopPropagation();
    };
    element.addEventListener('mousedown', press);
    return () => {
      element.removeEventListener('mousedown', press);
    };
  }, []);
}
