'use client';

/** What a Library item looks like: its picture, player, or opening text. */
import type { JSX } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';

import type { LibraryItem } from './resource-item-data';

/** The media types the API streams for viewing; everything else is downloaded. */
const MEDIA = {
  image: /^image\/(?:jpeg|png|gif|webp)$/,
  audio: /^audio\/(?:mpeg|mp4|ogg|wav|webm)$/,
  video: /^video\/(?:mp4|ogg|webm)$/,
} as const;

/** Props for {@link ResourcePreview}. */
export interface ResourcePreviewProps {
  readonly item: LibraryItem;
  /** The item's name, which describes its picture to a screen reader. */
  readonly title: string;
}

function mediaHref(item: LibraryItem): string {
  return `/v1/orgs/${encodeURIComponent(item.orgId)}/deliverables/${encodeURIComponent(item.id)}/preview`;
}

interface ExcerptProps {
  readonly text: string;
  readonly markdown: boolean;
}

/** The opening text of a file. */
function Excerpt({ text, markdown }: ExcerptProps): JSX.Element {
  return (
    <div className="bg-surface-container text-on-surface text-body-medium rounded-lg p-4 wrap-anywhere">
      {markdown ? (
        <StaticMarkdown value={text} />
      ) : (
        <p className="max-w-[75ch] whitespace-pre-wrap">{text}</p>
      )}
    </div>
  );
}

/** Preview one item, or render nothing when there is nothing to show of it. */
export function ResourcePreview({ item, title }: ResourcePreviewProps): JSX.Element | null {
  const { metadata } = item;
  if ('canonicalUrl' in metadata) {
    return metadata.thumbnailUrl ? (
      <img src={metadata.thumbnailUrl} alt="" className="w-full rounded-lg object-contain" />
    ) : null;
  }
  const mimeType = (metadata.mimeType ?? '').toLowerCase();
  if (metadata.kind === 'file') {
    if (MEDIA.image.test(mimeType))
      return (
        <img
          src={mediaHref(item)}
          alt={title}
          className="max-h-[80dvh] rounded-lg object-contain"
        />
      );
    if (MEDIA.audio.test(mimeType))
      return <audio controls src={mediaHref(item)} aria-label={title} className="w-full" />;
    if (MEDIA.video.test(mimeType))
      return (
        <video
          controls
          src={mediaHref(item)}
          aria-label={title}
          className="max-h-[80dvh] w-full rounded-lg"
        />
      );
  }
  return item.excerpt ? (
    <Excerpt text={item.excerpt} markdown={mimeType.startsWith('text/markdown')} />
  ) : null;
}
