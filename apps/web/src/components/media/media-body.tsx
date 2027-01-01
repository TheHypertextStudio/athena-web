'use client';

/** What one inline media block shows: a player, a picture, or a file with its actions. */
import { Mic } from '@docket/ui/icons';
import type { JSX } from 'react';

import { FileCard } from './file-card';
import { AudioPlayer, VideoPlayer } from './media-player';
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
  const { src, fileName } = media;
  if (media.kind === 'video') return <VideoPlayer src={src} label={fileName} />;
  if (media.kind === 'audio') {
    return (
      <div className="flex min-w-0 flex-col gap-1">
        <span className="text-on-surface text-title-small flex items-center gap-2.5">
          <Mic aria-hidden className="text-on-surface-variant size-5 shrink-0" />
          <span className="truncate">{fileName}</span>
        </span>
        <AudioPlayer src={src} label={fileName} />
      </div>
    );
  }
  return (
    <div className="flex min-w-0 flex-col gap-2">
      {PICTURE_TYPE.test(media.mimeType) ? (
        <ZoomableImage
          src={src}
          alt={fileName}
          downloadHref={src}
          loading="lazy"
          className="max-h-[60dvh] max-w-full rounded-md object-contain"
        />
      ) : null}
      <FileCard
        name={fileName}
        fileName={fileName}
        mimeType={media.mimeType}
        byteSize={media.byteSize}
        downloadHref={src}
        previewSrc={src}
      />
    </div>
  );
}
