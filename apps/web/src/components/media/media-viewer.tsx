'use client';

/** The one full-size view that every kind of media opens into. */
import { Download, OpenInNew, X } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { Button, Dialog, DialogClose, DialogContent, DialogTitle } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

import { MediaFacts } from './media-facts';
import { useMediaOrigin } from './media-origin';
import { useViewerControls } from './use-viewer-controls';

/** Props for {@link MediaViewer}. */
export interface MediaViewerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly name: string;
  /** One short line: what it is and how big. */
  readonly facts: readonly string[];
  /** Where the original opens in a tab of its own, when it can. */
  readonly openHref?: string | undefined;
  /** Where it downloads from, when it can be. */
  readonly downloadHref?: string | undefined;
  /** What it is saved as. */
  readonly fileName?: string | undefined;
  /** The controls for this kind of media, shown in the floating toolbar. */
  readonly tools?: ReactNode;
  /** Makes the toolbar as wide as it can be, for controls with a slider. */
  readonly wideTools?: boolean | undefined;
  /**
   * What the controls do. `fade` hides them after a moment without use, `stay` keeps them until a
   * tap, and `fixed` stands them above and below media that is read rather than looked at.
   */
  readonly controls?: 'fade' | 'stay' | 'fixed' | undefined;
  /** What a click, or a double tap on a touch screen, does to the media. */
  readonly onPress?: (() => void) | undefined;
  /** The picture, video or pages. */
  readonly children: ReactNode;
}

/**
 * The media over the whole window on black, in either theme.
 *
 * @remarks
 * Its name, where it is from and its controls lie over it. They fade after a moment so only the
 * media is left. Moving the mouse, pressing a key or tapping brings them back. They stay in the page
 * while hidden, so a screen reader or the Tab key still reaches them.
 */
export function MediaViewer(props: MediaViewerProps): JSX.Element {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        presentation={{ kind: 'media' }}
        showClose={false}
        aria-describedby={undefined}
        onOpenAutoFocus={focusView}
      >
        <ViewerBody {...props} />
      </DialogContent>
    </Dialog>
  );
}

/** Starts the keyboard on the view itself, so no control opens with a focus ring nobody asked for. */
function focusView(event: Event): void {
  event.preventDefault();
  if (event.currentTarget instanceof HTMLElement) event.currentTarget.focus();
}

/** What is inside the window, mounted with it so the controls show each time it opens. */
function ViewerBody(props: MediaViewerProps): JSX.Element {
  const { controls = 'fade', tools, onPress } = props;
  const { ref, hidden, watch, onStageClick } = useViewerControls(controls, onPress);
  const fixed = controls === 'fixed';
  const bar = cn(
    'flex shrink-0 transition-opacity duration-(--dur-slow)',
    !fixed && 'pointer-events-none absolute inset-x-0 *:pointer-events-auto',
    hidden && 'opacity-0 *:pointer-events-none',
  );
  return (
    <div
      ref={ref}
      className="relative flex min-h-0 flex-1 flex-col"
      onPointerDownCapture={watch.onPointerDownCapture}
      onPointerMove={watch.onPointerMove}
      onKeyDown={watch.onKeyDown}
    >
      <div
        role="presentation"
        onClick={onStageClick}
        className={cn(
          'flex overflow-auto overscroll-contain',
          fixed ? 'order-2 min-h-0 flex-1' : 'absolute inset-0 touch-manipulation',
        )}
      >
        {props.children}
      </div>
      <ViewerHeader {...props} className={cn(bar, 'top-0 order-1', !fixed && SHADE_TOP)} />
      {tools ? (
        <div
          className={cn(
            bar,
            'bottom-0 order-3 justify-center px-3 pt-3 pb-[max(1rem,env(safe-area-inset-bottom))]',
            !fixed && SHADE_BOTTOM,
          )}
        >
          <div
            role="toolbar"
            aria-label="Viewer controls"
            className={cn(
              'bg-surface-container flex min-w-0 items-center gap-1 rounded-full p-1',
              props.wideTools && 'w-full max-w-2xl px-3',
            )}
          >
            {tools}
          </div>
        </div>
      ) : null}
    </div>
  );
}

/** Dark enough under the text for white to read on a white picture, then gone. */
const SHADE_TOP = 'from-scrim/80 via-scrim/65 bg-linear-to-b via-70% to-transparent pb-10';
const SHADE_BOTTOM = 'from-scrim/65 bg-linear-to-t to-transparent pt-10';

type ViewerHeaderProps = Pick<
  MediaViewerProps,
  'name' | 'facts' | 'openHref' | 'downloadHref' | 'fileName'
> & { readonly className: string };

/** Close, what it is and where it is from, then what can be done with the file. */
function ViewerHeader(props: ViewerHeaderProps): JSX.Element {
  const { name, openHref, downloadHref } = props;
  const origin = useMediaOrigin();
  return (
    <div
      className={cn(
        'items-start gap-2 px-2 pt-[max(0.5rem,env(safe-area-inset-top))] pb-2',
        props.className,
      )}
    >
      <DialogClose asChild>
        <Button type="button" variant="ghost" controlSize="md" iconOnly aria-label="Close">
          <X aria-hidden className="size-5" />
        </Button>
      </DialogClose>
      <div className="min-w-0 flex-1 pt-1.5">
        <DialogTitle className="text-title-medium line-clamp-2 wrap-anywhere">{name}</DialogTitle>
        <p className="text-body-medium tabular-nums">
          <MediaFacts facts={props.facts} />
        </p>
        {origin ? <p className="text-body-medium line-clamp-2">{origin}</p> : null}
      </div>
      {openHref ? (
        <Button asChild variant="ghost" controlSize="md" iconOnly>
          <a href={openHref} target="_blank" rel="noopener noreferrer" aria-label="Open original">
            <OpenInNew aria-hidden className="size-5" />
          </a>
        </Button>
      ) : null}
      {downloadHref ? (
        <Button asChild variant="ghost" controlSize="md" iconOnly>
          <a
            href={downloadHref}
            download={props.fileName ?? ''}
            aria-label={`Download ${name}`}
            data-control=""
            data-native-navigation=""
          >
            <Download aria-hidden className="size-5" />
          </a>
        </Button>
      ) : null}
    </div>
  );
}
