'use client';

/** The one full-size view that every kind of media opens into. */
import { Download, X } from '@docket/ui/icons';
import { Button, Dialog, DialogClose, DialogContent, DialogTitle } from '@docket/ui/primitives';
import type { JSX, ReactNode } from 'react';

import { useMediaOrigin } from './media-origin';

/** Props for {@link MediaViewer}. */
export interface MediaViewerProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly name: string;
  /** One short line: what it is and how big. */
  readonly facts: string;
  /** Where it downloads from, when it can be. */
  readonly downloadHref?: string | undefined;
  /** What it is saved as. */
  readonly fileName?: string | undefined;
  /** The controls for this kind of media, shown in the floating toolbar. */
  readonly tools?: ReactNode;
  /** The picture or pages, on a surface of their own. */
  readonly children: ReactNode;
}

/**
 * A header that names the thing and says where it is from, the thing on a surface of its own, and a
 * floating toolbar with download set apart as the main action.
 *
 * @remarks
 * The whole screen on a phone, and a panel over the dimmed page where there is room. The media sits
 * on one band of its own tone, which the header and the controls never cover, so a white, dark or
 * see-through picture keeps its edge without an outline.
 */
export function MediaViewer(props: MediaViewerProps): JSX.Element {
  const origin = useMediaOrigin();
  const { name, downloadHref, tools } = props;
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent
        presentation={{ kind: 'responsive-fullscreen', size: 'workspace' }}
        showClose={false}
        aria-describedby={undefined}
      >
        <div className="flex shrink-0 items-start gap-3 p-3">
          <DialogClose asChild>
            <Button type="button" variant="secondary" controlSize="sm" iconOnly aria-label="Close">
              <X aria-hidden className="size-5" />
            </Button>
          </DialogClose>
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-title-medium wrap-anywhere">{name}</DialogTitle>
            <p className="text-on-surface-variant text-label-medium tabular-nums">{props.facts}</p>
            {origin ? (
              <p className="text-on-surface-variant text-body-medium line-clamp-2">{origin}</p>
            ) : null}
          </div>
        </div>
        <div className="bg-surface-container-highest flex min-h-40 flex-1 overflow-auto">
          {props.children}
        </div>
        <div className="flex shrink-0 items-center justify-center gap-2 p-3">
          {tools ? (
            <div
              role="toolbar"
              aria-label="Viewer controls"
              className="bg-primary-container text-on-primary-container flex min-w-0 items-center gap-1 rounded-full p-1"
            >
              {tools}
            </div>
          ) : null}
          {downloadHref ? (
            <Button asChild controlSize="lg" iconOnly className="rounded-2xl">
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
      </DialogContent>
    </Dialog>
  );
}
