'use client';

/** What one inline media block shows: a player, a picture, or a file with its actions. */
import { formatBytes } from '@docket/ui';
import { Download, Mic } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { fileFormatIcon } from '@/components/library/resource-icon';

import { PdfDisclosure } from './pdf-disclosure';
import { ZoomableImage } from './zoomable-image';

/** Picture types a browser can draw, including one that was inserted as a file. */
const PICTURE_TYPE = /^image\/(?:png|jpeg|gif|webp)$/i;

/** Props for {@link MediaBody}. */
export interface MediaBodyProps {
  readonly kind: 'video' | 'audio' | 'file';
  /** Authorized address of the uploaded bytes. */
  readonly src: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
}

/** The body of an inline media block, shared by the editor and the read-only renderer. */
export function MediaBody(media: MediaBodyProps): JSX.Element {
  if (media.kind === 'video') {
    return (
      <video
        controls
        playsInline
        preload="metadata"
        src={media.src}
        aria-label={media.fileName}
        className="max-h-[60dvh] w-full rounded-md"
      />
    );
  }
  if (media.kind === 'audio') {
    return (
      <div className="flex flex-col gap-2">
        <span className="text-on-surface text-title-small flex items-center gap-2">
          <Mic aria-hidden className="text-on-surface-variant size-4 shrink-0" />
          <span className="truncate">{media.fileName}</span>
        </span>
        <audio
          controls
          preload="metadata"
          src={media.src}
          aria-label={media.fileName}
          className="w-full"
        />
      </div>
    );
  }
  return <FileBody {...media} />;
}

function FileBody({ src, fileName, mimeType, byteSize }: MediaBodyProps): JSX.Element {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(fileName)?.[1]?.toUpperCase() ?? 'FILE';
  const Icon = fileFormatIcon(mimeType, fileName);
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {PICTURE_TYPE.test(mimeType) ? (
        <ZoomableImage
          src={src}
          alt={fileName}
          loading="lazy"
          className="max-h-[60dvh] max-w-full rounded-md object-contain"
        />
      ) : null}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <Icon aria-hidden className="text-on-surface-variant size-5 shrink-0" />
          <div className="min-w-0">
            <p className="text-on-surface text-title-small truncate">{fileName}</p>
            <p className="text-on-surface-variant text-label-medium font-mono tabular-nums">
              {extension} · {formatBytes(byteSize)}
            </p>
          </div>
        </div>
        <Button asChild variant="secondary" size="sm">
          <a href={src} download={fileName} data-native-navigation="">
            <Download aria-hidden className="size-4" />
            Download
          </a>
        </Button>
      </div>
      {mimeType === 'application/pdf' ? <PdfDisclosure src={src} fileName={fileName} /> : null}
    </div>
  );
}
