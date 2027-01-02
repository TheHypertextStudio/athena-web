'use client';

/**
 * A picture shown inline that opens at full size.
 *
 * @remarks
 * Shared by every surface that shows an uploaded or linked image, so a screenshot reads the same in
 * a description, a comment, an update, and a list of attached files.
 */
import { FitScreen, ZoomIn, ZoomOut } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { Button, focusRing } from '@docket/ui/primitives';
import { type JSX, type RefObject, useRef, useState } from 'react';

import { MediaViewer } from './media-viewer';

/**
 * A picture's own edge, over a checkerboard that only shows through see-through parts, so a white,
 * dark or see-through picture all show where they end.
 */
export const PICTURE_EDGE = 'border-outline picture-backing rounded-corner-xs border';

/** Props for {@link ImageViewer}. */
export interface ImageViewerProps {
  readonly src: string;
  /** The picture's description; empty for a decorative image. */
  readonly alt: string;
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  /** Where the original downloads from, when this surface offers that. */
  readonly downloadHref?: string | undefined;
}

/**
 * One picture over the whole window in the {@link MediaViewer}. A click or a double tap switches
 * between fitted and actual size.
 */
export function ImageViewer({
  src,
  alt,
  open,
  onOpenChange,
  downloadHref,
}: ImageViewerProps): JSX.Element {
  const zoom = useZoom();
  const { pixels, scale } = zoom;
  return (
    <MediaViewer
      open={open}
      onOpenChange={(next) => {
        if (!next) zoom.fit();
        onOpenChange(next);
      }}
      name={alt || 'Image'}
      facts={pixels ? ['Image', `${String(pixels.width)} × ${String(pixels.height)}`] : ['Image']}
      openHref={src}
      downloadHref={downloadHref}
      tools={<ZoomTools zoom={zoom} />}
      onPress={() => {
        if (scale === null) zoom.to(1);
        else zoom.fit();
      }}
    >
      <img
        ref={zoom.picture}
        src={src}
        alt={alt}
        onLoad={zoom.measure}
        style={scale === null || !pixels ? undefined : { width: pixels.width * scale }}
        // `m-auto` centers a picture smaller than the window and still lets a larger one scroll from
        // its top-left corner, which flex centering would cut off.
        className={cn(
          'picture-backing m-auto',
          scale === null
            ? 'max-h-full max-w-full cursor-zoom-in object-contain'
            : 'max-w-none shrink-0 cursor-zoom-out',
        )}
      />
    </MediaViewer>
  );
}

/** A picture Docket serves itself can be saved, whether or not the caller names a file. */
export function savable(src: string): string | undefined {
  return src.startsWith('/') ? src : undefined;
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
          className={cn(PICTURE_EDGE, props.className)}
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
        downloadHref={props.downloadHref ?? savable(src)}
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
  /** The chosen fraction of its own size, or `null` while it is fitted to the window. */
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

interface ZoomToolsProps {
  readonly zoom: Zoom;
}

/** Zoom out, how far in it is, zoom in, and fit. */
function ZoomTools({ zoom }: ZoomToolsProps): JSX.Element {
  const { shown } = zoom;
  const smaller = shown === null ? undefined : SCALES.filter((step) => step < shown - 0.001).at(-1);
  const larger = shown === null ? undefined : SCALES.find((step) => step > shown + 0.001);
  return (
    <>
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
      <span className="text-label-medium w-12 text-center tabular-nums">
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
    </>
  );
}
