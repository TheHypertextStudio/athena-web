'use client';

/**
 * A picture shown inline that opens at full size.
 *
 * @remarks
 * Shared by every surface that shows an uploaded or linked image, so a screenshot reads the same in
 * a description, a comment, an update, and a list of attached files.
 */
import { Download, X } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  focusRing,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

/** Props for {@link ImageViewer}. */
export interface ImageViewerProps {
  readonly src: string;
  /** The picture's description; empty for a decorative image. */
  readonly alt: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Where the original downloads from, when it is a file a person attached. */
  readonly downloadHref?: string | undefined;
}

/**
 * One picture, enlarged over the page it came from, under its name.
 *
 * @remarks
 * A panel over the dimmed page on a wide screen, so it reads as the picture opened from where the
 * reader was, and the whole screen on a phone. Pressing the picture switches between fitted and
 * actual size.
 */
export function ImageViewer({
  src,
  alt,
  open,
  onOpenChange,
  downloadHref,
}: ImageViewerProps): JSX.Element {
  const [actualSize, setActualSize] = useState(false);
  const name = alt || 'Image';
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) setActualSize(false);
        onOpenChange(next);
      }}
    >
      <DialogContent
        presentation={{ kind: 'responsive-fullscreen', size: 'workspace' }}
        showClose={false}
        aria-describedby={undefined}
      >
        <div className="flex shrink-0 items-center gap-1 py-2 pr-2 pl-4 max-sm:pt-[max(0.5rem,env(safe-area-inset-top))]">
          <DialogTitle className="text-title-small min-w-0 flex-1 truncate">{name}</DialogTitle>
          {downloadHref ? (
            <Button asChild variant="ghost" controlSize="sm" iconOnly>
              <a href={downloadHref} download aria-label="Download" data-native-navigation="">
                <Download aria-hidden className="size-5" />
              </a>
            </Button>
          ) : null}
          <DialogClose asChild>
            <Button type="button" variant="ghost" controlSize="sm" iconOnly aria-label="Close">
              <X aria-hidden className="size-5" />
            </Button>
          </DialogClose>
        </div>
        <div className="flex min-h-0 flex-1 overflow-auto">
          <button
            type="button"
            aria-label={actualSize ? 'Fit to screen' : 'Show actual size'}
            onClick={() => {
              setActualSize((value) => !value);
            }}
            // `m-auto` centers a picture smaller than the panel and still lets a larger one scroll
            // from its top-left corner, which flex centering would cut off.
            className={cn(
              'm-auto block',
              actualSize ? 'cursor-zoom-out' : 'max-w-full cursor-zoom-in',
              focusRing,
            )}
          >
            <img
              src={src}
              alt={alt}
              className={
                actualSize
                  ? 'max-w-none'
                  : 'max-h-[calc(100dvh-5rem)] max-w-full object-contain sm:max-h-[calc(min(85dvh,48rem)-4rem)]'
              }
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
  readonly downloadHref?: string | undefined;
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
      <ImageViewer
        src={src}
        alt={alt}
        open={open}
        onOpenChange={setOpen}
        downloadHref={props.downloadHref}
      />
    </>
  );
}
