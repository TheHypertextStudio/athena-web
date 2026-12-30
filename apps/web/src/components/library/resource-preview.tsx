'use client';

/** What a Library item looks like: its picture, player, document viewer, or opening text. */
import type { JSX } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';
import { workResourceFileHref } from '@/lib/use-work-resources';
import { Surface } from '@docket/ui/primitives';

import type { LibraryFileMetadata, LibraryItem } from './resource-item-data';
import { DocxViewer } from './viewers/docx-viewer';
import { resolveApprovedEmbed } from './viewers/embed-registry';
import { isMarkdownFile, MarkdownViewer } from './viewers/markdown-viewer';
import { isMermaidFile, MermaidViewer } from './viewers/mermaid-viewer';
import { PdfViewer } from './viewers/pdf-viewer';
import { SlideDeckViewer } from './viewers/slide-deck-viewer';
import { SpreadsheetViewer } from './viewers/spreadsheet-viewer';
import { ThirdPartyEmbed } from './viewers/third-party-embed';
import { useViewerHost } from './viewers/viewer-host-context';

/** The media types the API streams for viewing; everything else is downloaded. */
const MEDIA = {
  image: /^image\/(?:jpeg|png|gif|webp)$/,
  audio: /^audio\/(?:mpeg|mp4|ogg|wav|webm)$/,
  video: /^video\/(?:mp4|ogg|webm)$/,
} as const;

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const PPTX_MIME = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const DOCX_MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const INLINE_PDF_SUBJECTS = ['task', 'project', 'program', 'initiative'] as const;

/** Props for {@link ResourcePreview}. */
export interface ResourcePreviewProps {
  readonly item: LibraryItem;
  /** The item's name, which describes its picture or viewer to a screen reader. */
  readonly title: string;
}

function wrapBleedMedia(node: JSX.Element, bleed: boolean, paddingClass = 'p-3'): JSX.Element {
  if (!bleed) return node;
  return (
    <div
      className={`flex min-h-0 flex-1 items-center justify-center overflow-auto ${paddingClass}`}
    >
      {node}
    </div>
  );
}

function renderExternalResource(
  metadata: Extract<LibraryItem['metadata'], { canonicalUrl: string }>,
  title: string,
  bleed: boolean,
): JSX.Element | null {
  const embed = resolveApprovedEmbed(metadata.canonicalUrl);
  if (embed) {
    return <ThirdPartyEmbed embed={embed} title={title} thumbnailUrl={metadata.thumbnailUrl} />;
  }
  if (!metadata.thumbnailUrl) return null;
  return wrapBleedMedia(
    <img src={metadata.thumbnailUrl} alt="" className="max-h-full w-full object-contain" />,
    bleed,
  );
}

/** Preview one item, or render nothing when there is nothing to show of it. */
export function ResourcePreview({ item, title }: ResourcePreviewProps): JSX.Element | null {
  const { metadata } = item;
  const { bleed } = useViewerHost();
  if ('canonicalUrl' in metadata) return renderExternalResource(metadata, title, bleed);
  if (metadata.kind === 'url' && item.sourceUrl) {
    const embed = resolveApprovedEmbed(item.sourceUrl);
    if (embed) return <ThirdPartyEmbed embed={embed} title={title} />;
  }
  const mimeType = (metadata.mimeType ?? '').toLowerCase();
  if (metadata.kind === 'file') {
    const filePreview = renderFilePreview(item, metadata, mimeType, title, bleed);
    if (filePreview) return filePreview;
  }
  return item.excerpt ? (
    <Excerpt
      text={item.excerpt}
      markdown={isMarkdownFile(mimeType, metadata.fileName ?? '')}
      bleed={bleed}
    />
  ) : null;
}

function renderMediaPreview(
  src: string,
  mimeType: string,
  title: string,
  bleed: boolean,
): JSX.Element | null {
  if (MEDIA.image.test(mimeType)) {
    const imgClass = bleed
      ? 'max-h-full max-w-full object-contain'
      : 'max-h-[80dvh] rounded-lg object-contain';
    return wrapBleedMedia(<img src={src} alt={title} className={imgClass} />, bleed);
  }
  if (MEDIA.audio.test(mimeType)) {
    const player = <audio controls src={src} aria-label={title} className="w-full" />;
    return wrapBleedMedia(
      bleed ? <div className="w-full max-w-xl">{player}</div> : player,
      bleed,
      'p-4',
    );
  }
  if (MEDIA.video.test(mimeType)) {
    const videoClass = bleed ? 'max-h-full max-w-full' : 'max-h-[80dvh] w-full rounded-lg';
    return wrapBleedMedia(
      <video controls src={src} aria-label={title} className={videoClass} />,
      bleed,
    );
  }
  return null;
}

function renderFilePreview(
  item: LibraryItem,
  metadata: LibraryFileMetadata,
  mimeType: string,
  title: string,
  bleed: boolean,
): JSX.Element | null {
  const media = renderMediaPreview(mediaHref(item), mimeType, title, bleed);
  if (media) return media;
  const fileName = metadata.fileName ?? title;
  if (mimeType === 'application/pdf') {
    const openUrl = inlinePdfUrl(item, metadata);
    const src = openUrl ?? metadata.downloadUrl;
    return src ? (
      <PdfViewer
        src={src}
        openUrl={openUrl}
        downloadUrl={metadata.downloadUrl}
        title={title}
        fileName={fileName}
      />
    ) : null;
  }
  return metadata.downloadUrl
    ? renderDocumentViewer(metadata.downloadUrl, mimeType, fileName, title)
    : null;
}

function renderDocumentViewer(
  downloadUrl: string,
  mimeType: string,
  fileName: string,
  title: string,
): JSX.Element | null {
  if (isMermaidFile(mimeType, fileName)) {
    return <MermaidViewer downloadUrl={downloadUrl} title={title} fileName={fileName} />;
  }
  if (isMarkdownFile(mimeType, fileName)) {
    return <MarkdownViewer downloadUrl={downloadUrl} title={title} fileName={fileName} />;
  }
  if (isSpreadsheet(mimeType, fileName)) {
    const normalizedMime =
      mimeType || (fileName.toLowerCase().endsWith('.csv') ? 'text/csv' : XLSX_MIME);
    return (
      <SpreadsheetViewer
        downloadUrl={downloadUrl}
        mimeType={normalizedMime}
        title={title}
        fileName={fileName}
      />
    );
  }
  if (mimeType === PPTX_MIME || fileName.toLowerCase().endsWith('.pptx')) {
    return <SlideDeckViewer downloadUrl={downloadUrl} title={title} fileName={fileName} />;
  }
  if (mimeType === DOCX_MIME || fileName.toLowerCase().endsWith('.docx')) {
    return <DocxViewer downloadUrl={downloadUrl} title={title} fileName={fileName} />;
  }
  return null;
}

function isSpreadsheet(mimeType: string, fileName: string): boolean {
  const lower = fileName.toLowerCase();
  return (
    mimeType === XLSX_MIME ||
    mimeType === 'text/csv' ||
    mimeType === 'text/tab-separated-values' ||
    lower.endsWith('.xlsx') ||
    lower.endsWith('.csv') ||
    lower.endsWith('.tsv')
  );
}

function inlinePdfUrl(item: LibraryItem, metadata: LibraryFileMetadata): string | null {
  if (metadata.subjectType === 'comment' || metadata.subjectType === 'update') {
    return mediaHref(item);
  }
  const subject = INLINE_PDF_SUBJECTS.find((kind) => kind === metadata.subjectType);
  if (!subject) return null;
  return workResourceFileHref(item.orgId, subject, metadata.subjectId, item.id, true);
}

function mediaHref(item: LibraryItem): string {
  return `/v1/orgs/${encodeURIComponent(item.orgId)}/deliverables/${encodeURIComponent(item.id)}/preview`;
}

interface ExcerptProps {
  readonly text: string;
  readonly markdown: boolean;
  readonly bleed: boolean;
}

/** The opening text of a file. */
function Excerpt({ text, markdown, bleed }: ExcerptProps): JSX.Element {
  return (
    <Surface
      tone={bleed ? 'page' : 'card'}
      shape={bleed ? 'none' : 'small'}
      className={
        bleed
          ? 'text-on-surface text-body-medium min-h-0 flex-1 overflow-y-auto px-4 py-4 wrap-anywhere @2xl:px-8'
          : 'text-on-surface text-body-medium p-3 wrap-anywhere'
      }
    >
      <div className={bleed ? 'mx-auto max-w-[var(--reading-measure)]' : ''}>
        {markdown ? (
          <StaticMarkdown value={text} />
        ) : (
          <p className="max-w-[var(--reading-measure)] whitespace-pre-wrap">{text}</p>
        )}
      </div>
    </Surface>
  );
}
