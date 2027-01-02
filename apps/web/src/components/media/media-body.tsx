'use client';

/** What one inline media block shows: a player, a picture, or a file with its actions. */
import type { JSX } from 'react';

import { FileCard } from './file-card';
import { AudioCard } from './media-player';
import { PictureCard } from './picture-card';
import { VideoCard } from './video-card';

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
  /** Off where a reader is only meant to look or listen, such as a public page. */
  readonly downloadable?: boolean | undefined;
}

/** The body of an inline media block, shared by the editor and the read-only renderer. */
export function MediaBody(media: MediaBodyProps): JSX.Element {
  const { src, fileName, mimeType, byteSize, downloadable = true } = media;
  const downloadHref = downloadable ? src : undefined;
  const file = { name: fileName, fileName, mimeType, byteSize, downloadHref };
  if (media.kind === 'video') return <VideoCard {...file} src={src} />;
  if (media.kind === 'audio') return <AudioCard {...file} src={src} />;
  if (PICTURE_TYPE.test(mimeType)) {
    return (
      <PictureCard
        src={src}
        alt={fileName}
        fileName={fileName}
        byteSize={byteSize}
        downloadHref={downloadHref}
        downloadable={downloadable}
      />
    );
  }
  return <FileCard {...file} previewSrc={src} />;
}
