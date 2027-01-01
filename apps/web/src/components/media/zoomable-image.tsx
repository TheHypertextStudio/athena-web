'use client';

/**
 * A picture shown inline that opens at full size.
 *
 * @remarks
 * Shared by every surface that shows an uploaded or linked image, so a screenshot reads the same in
 * a description, a comment, an update, and a list of attached files.
 */
import { cn } from '@docket/ui/lib/utils';
import { Dialog, DialogContent, DialogTitle, focusRing } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

/** Props for {@link ImageViewer}. */
export interface ImageViewerProps {
  readonly src: string;
  /** The picture's description; empty for a decorative image. */
  readonly alt: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
}

/** The full-screen view of one picture. Pressing it switches between fitted and actual size. */
export function ImageViewer({ src, alt, open, onOpenChange }: ImageViewerProps): JSX.Element {
  const [actualSize, setActualSize] = useState(false);
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setActualSize(false);
        onOpenChange(next);
      }}
    >
      <DialogContent presentation={{ kind: 'fullscreen' }} aria-describedby={undefined}>
        <DialogTitle className="sr-only">{alt || 'Image'}</DialogTitle>
        <div className="flex min-h-0 flex-1 overflow-auto p-4">
          <button
            type="button"
            aria-label={actualSize ? 'Fit to screen' : 'Show actual size'}
            onClick={() => {
              setActualSize((value) => !value);
            }}
            // `m-auto` centers a picture smaller than the screen and still lets a larger one scroll
            // from its top-left corner, which flex centering would cut off.
            className={cn(
              'm-auto rounded-md',
              actualSize ? 'cursor-zoom-out' : 'h-full w-full cursor-zoom-in',
              focusRing,
            )}
          >
            <img
              src={src}
              alt={alt}
              className={actualSize ? 'max-w-none' : 'h-full w-full object-contain'}
            />
          </button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

/** Props for {@link ZoomableImage}. */
export interface ZoomableImageProps {
  readonly src: string;
  readonly alt: string;
  /** Classes for the picture. */
  readonly className?: string | undefined;
  /** Classes for the control around the picture. */
  readonly frameClassName?: string | undefined;
  readonly title?: string | undefined;
  readonly loading?: 'lazy' | undefined;
  readonly itemProp?: string | undefined;
}

/** An inline picture that opens {@link ImageViewer} when pressed. */
export function ZoomableImage(props: ZoomableImageProps): JSX.Element {
  const { src, alt, frameClassName } = props;
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        aria-label={alt ? `View ${alt} full size` : 'View image full size'}
        onClick={() => {
          setOpen(true);
        }}
        className={cn('block max-w-full cursor-zoom-in rounded-lg', focusRing, frameClassName)}
      >
        <img
          src={src}
          alt={alt}
          className={props.className}
          title={props.title}
          loading={props.loading}
          itemProp={props.itemProp}
        />
      </button>
      <ImageViewer src={src} alt={alt} open={open} onOpenChange={setOpen} />
    </>
  );
}
