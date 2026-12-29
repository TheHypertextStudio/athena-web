'use client';

/** What a Library item looks like: its picture, player, document viewer, or opening text. */
import type { JSX } from 'react';

import { StaticMarkdown } from '@/components/editor/static-markdown';
import { workResourceFileHref } from '@/lib/use-work-resources';

import type { LibraryFileMetadata, LibraryItem } from './resource-item-data';
import { DocxViewer } from './viewers/docx-viewer';
import { resolveApprovedEmbed } from './viewers/embed-registry';
import { isMarkdownFile, MarkdownViewer } from './viewers/markdown-viewer';
import { PdfViewer } from './viewers/pdf-viewer';
import { SlideDeckViewer } from './viewers/slide-deck-viewer';
import { SpreadsheetViewer } from './viewers/spreadsheet-viewer';
import { ThirdPartyEmbed } from './viewers/third-party-embed';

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

/** Preview one item, or render nothing when there is nothing to show of it. */
export function ResourcePreview({ item, title }: ResourcePreviewProps): JSX.Element | null {
  const { metadata } = item;
  if ('canonicalUrl' in metadata) {
    const embed = resolveApprovedEmbed(metadata.canonicalUrl);
    if (embed) {
      return <ThirdPartyEmbed embed={embed} title={title} thumbnailUrl={metadata.thumbnailUrl} />;
    }
    return metadata.thumbnailUrl ? (
      <img src={metadata.thumbnailUrl} alt="" className="w-full rounded-lg object-contain" />
    ) : null;
  }
  if (metadata.kind === 'url' && item.sourceUrl) {
    const embed = resolveApprovedEmbed(item.sourceUrl);
    if (embed) return <ThirdPartyEmbed embed={embed} title={title} />;
  }
  const mimeType = (metadata.mimeType ?? '').toLowerCase();
  if (metadata.kind === 'file') {
    const filePreview = renderFilePreview(item, metadata, mimeType, title);
    if (filePreview) return filePreview;
  }
  return item.excerpt ? (
    <Excerpt text={item.excerpt} markdown={isMarkdownFile(mimeType, metadata.fileName ?? '')} />
  ) : null;
}

function renderFilePreview(
  item: LibraryItem,
  metadata: LibraryFileMetadata,
  mimeType: string,
  title: string,
): JSX.Element | null {
  if (MEDIA.image.test(mimeType)) {
    return (
      <img src={mediaHref(item)} alt={title} className="max-h-[80dvh] rounded-lg object-contain" />
    );
  }
  if (MEDIA.audio.test(mimeType)) {
    return <audio controls src={mediaHref(item)} aria-label={title} className="w-full" />;
  }
  if (MEDIA.video.test(mimeType)) {
    return (
      <video
        controls
        src={mediaHref(item)}
        aria-label={title}
        className="max-h-[80dvh] w-full rounded-lg"
      />
    );
  }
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
