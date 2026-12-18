'use client';

import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@docket/ui/primitives';
import type { JSX } from 'react';

/** One image resource opened for viewing. */
export interface ViewedImage {
  readonly title: string;
  readonly viewHref: string;
  readonly downloadHref: string;
}

/** Props for {@link ResourceImageViewer}. */
export interface ResourceImageViewerProps {
  /** The image being viewed; `null` closes the viewer. */
  readonly image: ViewedImage | null;
  readonly onClose: () => void;
}

/** Show an image resource in place, full screen on phones. */
export function ResourceImageViewer({ image, onClose }: ResourceImageViewerProps): JSX.Element {
  return (
    <Dialog
      open={image !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent
        presentation={{ kind: 'responsive-fullscreen', size: 'wide', height: 'tall' }}
        aria-describedby={undefined}
      >
        <DialogHeader>
          <DialogTitle className="wrap-anywhere">{image?.title ?? ''}</DialogTitle>
        </DialogHeader>
        <DialogBody className="flex min-h-0 flex-1 items-center justify-center">
          {image ? (
            <img
              src={image.viewHref}
              alt={image.title}
              className="max-h-full max-w-full rounded-lg object-contain"
            />
          ) : null}
        </DialogBody>
        <DialogFooter>
          {image ? (
            <Button asChild variant="secondary">
              <a href={image.downloadHref} download>
                Download
              </a>
            </Button>
          ) : null}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
