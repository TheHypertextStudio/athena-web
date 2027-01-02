'use client';

/** A picture in the same card as every other kind of media. */
import { formatBytes } from '@docket/ui';
import { FileImage, Maximize } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import { Button, focusRing } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useState } from 'react';

import { DownloadAction } from './download-action';
import { MediaRow } from './media-row';
import { ImageViewer, savable } from './zoomable-image';

/** Props for {@link PictureCard}. */
export interface PictureCardProps {
  readonly src: string;
  /** The picture's description, which also names it. */
  readonly alt: string;
  /** The stored size, when it is a file a person attached. */
  readonly byteSize?: number | undefined;
  /** What it is saved as. */
  readonly fileName?: string | undefined;
  readonly downloadHref?: string | undefined;
  /** Off where a reader is only meant to look, such as a public page. */
  readonly downloadable?: boolean | undefined;
  /** Whether the full-size view is open, for a caller that controls it. */
  readonly open?: boolean | undefined;
  readonly onOpenChange?: ((open: boolean) => void) | undefined;
  /** What pressing the picture does instead of opening it. */
  readonly onPicturePress?: (() => void) | undefined;
  readonly title?: string | undefined;
  readonly itemProp?: string | undefined;
  /** Keeps the picture short, for a draft that has its send button below. */
  readonly compact?: boolean | undefined;
  /** One more icon button after view and download. */
  readonly trailing?: ReactNode;
}

/**
 * The picture's name, type and size with view and download, then the picture to both edges of the card.
 */
export function PictureCard(props: PictureCardProps): JSX.Element {
  const { src, alt, byteSize, downloadable = true } = props;
  const [ownOpen, setOwnOpen] = useState(false);
  const [pixels, setPixels] = useState<string | null>(null);
  const open = props.open ?? ownOpen;
  const setOpen = props.onOpenChange ?? setOwnOpen;
  const name = pictureName(alt, props.fileName);
  const size = byteSize === undefined ? pixels : formatBytes(byteSize);
  const downloadHref = downloadable ? (props.downloadHref ?? savable(src)) : undefined;
  const show = (): void => {
    setOpen(true);
  };
  return (
    <>
      <MediaRow
        icon={FileImage}
        title={name}
        facts={size ? ['Image', size] : ['Image']}
        onOpen={show}
        actions={
          <PictureActions
            name={name}
            fileName={props.fileName}
            downloadHref={downloadHref}
            onView={show}
            trailing={props.trailing}
          />
        }
      >
        <div className="flex justify-center">
          <img
            src={src}
            alt={alt}
            title={props.title}
            itemProp={props.itemProp}
            loading="lazy"
            onLoad={(event) => {
              const { naturalWidth, naturalHeight } = event.currentTarget;
              if (naturalWidth) setPixels(`${String(naturalWidth)} × ${String(naturalHeight)}`);
            }}
            // The header's view button is the keyboard's way in; this is the pointer's.
            onClick={props.onPicturePress ?? show}
            className={cn(
              // See-through parts show a checkerboard. The card is the only frame, so the corners
              // stay square against the prose rule that rounds pictures.
              'picture-backing rounded-none! focus-visible:ring-inset',
              focusRing,
              'h-auto max-w-full cursor-zoom-in object-contain',
              props.compact ? 'max-h-40' : 'max-h-[60dvh]',
            )}
          />
        </div>
      </MediaRow>
      <ImageViewer
        src={src}
        alt={alt}
        open={open}
        onOpenChange={setOpen}
        downloadHref={downloadHref}
      />
    </>
  );
}

/** The picture's description, else its file name, else what it is. */
function pictureName(alt: string, fileName: string | undefined): string {
  if (alt !== '') return alt;
  return fileName ?? 'Image';
}

interface PictureActionsProps {
  readonly name: string;
  readonly fileName: string | undefined;
  readonly downloadHref: string | undefined;
  readonly onView: () => void;
  readonly trailing: ReactNode;
}

/** View and download, in the same places as on every other card. */
function PictureActions(props: PictureActionsProps): JSX.Element {
  const { name, downloadHref } = props;
  return (
    <>
      <Button
        type="button"
        variant="ghost"
        controlSize="sm"
        iconOnly
        aria-label={`View ${name} full size`}
        onClick={props.onView}
      >
        <Maximize aria-hidden className="size-5" />
      </Button>
      {downloadHref ? (
        <DownloadAction name={name} fileName={props.fileName ?? ''} href={downloadHref} />
      ) : null}
      {props.trailing}
    </>
  );
}
