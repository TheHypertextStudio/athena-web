'use client';

/** The one row that stands for something not drawn in place: a file, or a page elsewhere. */
import type { LucideIcon } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { focusRing, Surface } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

/** Props for {@link MediaRow}. */
export interface MediaRowProps {
  /** What assistive technology calls the row, when its title alone is not enough. */
  readonly label?: string | undefined;
  readonly icon: LucideIcon;
  readonly title: string;
  /** One short line under the title: a type and size, or a provider. */
  readonly meta: string;
  /** What pressing the title does, when it does anything. */
  readonly onOpen: (() => void) | null;
  /** Icon buttons at the end of the row. */
  readonly actions: ReactNode;
  /** What opens beneath the row. */
  readonly children?: ReactNode;
}

/**
 * An icon, a title, and its actions on one line.
 *
 * @remarks
 * A tonal container on a wide pane, and flush with the text column on a phone. Each action is an
 * icon button, so the title keeps the width.
 */
export function MediaRow(props: MediaRowProps): JSX.Element {
  const { icon: Icon, title, meta, onOpen } = props;
  const layout = 'flex min-w-0 flex-1 items-center gap-2.5 text-left';
  const identity = (
    <>
      <Icon aria-hidden className="text-on-surface-variant size-5 shrink-0" />
      <span className="min-w-0">
        <span className="text-on-surface text-title-small block wrap-anywhere">{title}</span>
        <span className="text-on-surface-variant text-label-medium block font-mono tabular-nums">
          {meta}
        </span>
      </span>
    </>
  );
  return (
    <Surface
      {...(props.label ? { as: 'section', 'aria-label': props.label } : {})}
      tone="card"
      shape="small"
      pad="tight"
      className="flex min-w-0 flex-col gap-2 max-sm:bg-transparent max-sm:px-0"
    >
      <div className="flex min-w-0 items-center gap-1">
        {onOpen ? (
          // A button beside this says what it does, so this one stays out of the tab order.
          <button type="button" tabIndex={-1} onClick={onOpen} className={cn(layout, focusRing)}>
            {identity}
          </button>
        ) : (
          <div className={layout}>{identity}</div>
        )}
        <div className="flex shrink-0 items-center gap-1 max-sm:-mr-1.5">{props.actions}</div>
      </div>
      {props.children}
    </Surface>
  );
}
