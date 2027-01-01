'use client';

/**
 * A picture shown inline that opens at full size.
 *
 * @remarks
 * Shared by every surface that shows an uploaded or linked image, so a screenshot reads the same in
 * a description, a comment, an update, and a list of attached files.
 */
import { Download, FitScreen, OpenInNew, X, ZoomIn, ZoomOut } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import {
  Button,
  Dialog,
  DialogClose,
  DialogContent,
  DialogTitle,
  focusRing,
} from '@docket/ui/primitives';
import { type JSX, type RefObject, useRef, useState } from 'react';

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
 * One picture, enlarged over the page it came from, with what it is and what can be done with it.
 *
 * @remarks
 * A panel over the dimmed page at every width, so the page it was opened from stays in sight. The
 * header names the picture and says it is an image and how big. The bar under it zooms, fits,
 * downloads, and opens the original. Pressing the picture switches between fitted and actual size.
 */
export function ImageViewer({
  src,
  alt,
  open,
  onOpenChange,
  downloadHref,
}: ImageViewerProps): JSX.Element {
  const name = alt || 'Image';
  // A picture Docket serves itself can always be saved, whether or not the caller names a file.
  const saveHref = downloadHref ?? (src.startsWith('/') ? src : undefined);
  const zoom = useZoom();
  const { pixels, scale } = zoom;
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) zoom.fit();
        onOpenChange(next);
      }}
    >
      <DialogContent
        presentation={{ kind: 'centered', size: 'workspace' }}
        showClose={false}
        aria-describedby={undefined}
      >
        <div className="flex shrink-0 items-center gap-2 py-2 pr-2 pl-4">
          <div className="min-w-0 flex-1">
            <DialogTitle className="text-title-small truncate">{name}</DialogTitle>
            <p className="text-on-surface-variant text-label-medium font-mono tabular-nums">
              {pixels ? `Image · ${String(pixels.width)} × ${String(pixels.height)}` : 'Image'}
            </p>
          </div>
          <DialogClose asChild>
            <Button type="button" variant="ghost" controlSize="sm" iconOnly aria-label="Close">
              <X aria-hidden className="size-5" />
            </Button>
          </DialogClose>
        </div>
        <div className="bg-surface-container flex min-h-40 flex-1 overflow-auto">
          <button
            type="button"
            aria-label={scale === null ? 'Show actual size' : 'Fit to screen'}
            onClick={() => {
              if (scale === null) zoom.to(1);
              else zoom.fit();
            }}
            // `m-auto` centers a picture smaller than the panel and still lets a larger one scroll
            // from its top-left corner, which flex centering would cut off.
            className={cn(
              'm-auto block',
              scale === null ? 'max-w-full cursor-zoom-in' : 'cursor-zoom-out',
              focusRing,
            )}
          >
            <img
              ref={zoom.picture}
              src={src}
              alt={alt}
              onLoad={zoom.measure}
              style={scale === null || !pixels ? undefined : { width: pixels.width * scale }}
              className={
                scale === null
                  ? 'max-h-[calc(min(85dvh,48rem)-7.5rem)] max-w-full object-contain'
                  : 'max-w-none'
              }
            />
          </button>
        </div>
        <ViewerBar zoom={zoom} src={src} downloadHref={saveHref} />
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
          // A hairline, so a white screenshot still shows where it ends on a white page.
          className={cn('border-outline-variant rounded-lg border', props.className)}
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

/** The scales the zoom buttons step through, as fractions of the picture's own size. */
const SCALES = [0.25, 0.5, 0.75, 1, 1.5, 2, 3, 4] as const;

/** A picture's own width and height. */
interface PictureSize {
  readonly width: number;
  readonly height: number;
}

/** How large the open picture is drawn. */
interface Zoom {
  readonly picture: RefObject<HTMLImageElement | null>;
  /** The picture's own size, once it has loaded. */
  readonly pixels: PictureSize | null;
  /** The chosen fraction of its own size, or `null` while it is fitted to the panel. */
  readonly scale: number | null;
  /** The fraction of its own size it is drawn at now, fitted or not. */
  readonly shown: number | null;
  readonly measure: () => void;
  readonly to: (scale: number) => void;
  readonly fit: () => void;
}

function useZoom(): Zoom {
  const picture = useRef<HTMLImageElement>(null);
  const [pixels, setPixels] = useState<Zoom['pixels']>(null);
  const [scale, setScale] = useState<number | null>(null);
  const [fitted, setFitted] = useState<number | null>(null);
  const measure = (): void => {
    const img = picture.current;
    if (!img?.naturalWidth) return;
    setPixels({ width: img.naturalWidth, height: img.naturalHeight });
    if (scale === null) setFitted(img.clientWidth / img.naturalWidth);
  };
  return {
    picture,
    pixels,
    scale,
    shown: scale ?? fitted,
    measure,
    to: setScale,
    fit: () => {
      setScale(null);
    },
  };
}

interface ViewerBarProps {
  readonly zoom: Zoom;
  readonly src: string;
  readonly downloadHref: string | undefined;
}

/** Zoom, fit, and the ways to take the picture elsewhere. */
function ViewerBar({ zoom, src, downloadHref }: ViewerBarProps): JSX.Element {
  const { shown } = zoom;
  const smaller = shown === null ? undefined : SCALES.filter((step) => step < shown - 0.001).at(-1);
  const larger = shown === null ? undefined : SCALES.find((step) => step > shown + 0.001);
  return (
    <div
      role="toolbar"
      aria-label="Image controls"
      className="flex shrink-0 flex-wrap items-center justify-center gap-1 p-2"
    >
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        iconOnly
        aria-label="Zoom out"
        disabled={smaller === undefined}
        onClick={() => {
          if (smaller !== undefined) zoom.to(smaller);
        }}
      >
        <ZoomOut aria-hidden className="size-5" />
      </Button>
      <span className="text-on-surface text-label-medium w-12 text-center font-mono tabular-nums">
        {shown === null ? '' : `${String(Math.round(shown * 100))}%`}
      </span>
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        iconOnly
        aria-label="Zoom in"
        disabled={larger === undefined}
        onClick={() => {
          if (larger !== undefined) zoom.to(larger);
        }}
      >
        <ZoomIn aria-hidden className="size-5" />
      </Button>
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        iconOnly
        aria-label="Fit to screen"
        disabled={zoom.scale === null}
        onClick={zoom.fit}
      >
        <FitScreen aria-hidden className="size-5" />
      </Button>
      <span aria-hidden className="bg-outline-variant mx-2 h-5 w-px" />
      {downloadHref ? (
        <Button asChild variant="ghost" controlSize="sm" iconOnly>
          <a href={downloadHref} download aria-label="Download" data-native-navigation="">
            <Download aria-hidden className="size-5" />
          </a>
        </Button>
      ) : null}
      <Button asChild variant="ghost" controlSize="sm" iconOnly>
        <a href={src} target="_blank" rel="noopener noreferrer" aria-label="Open original">
          <OpenInNew aria-hidden className="size-5" />
        </a>
      </Button>
    </div>
  );
}
