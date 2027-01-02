/** Semantic Markdown codec for uploaded inline video, audio, and file-card blocks. */
import { Lexer, marked } from 'marked';

import { decodeEditorEntities } from './text';

/** The only Docket document-media representation currently accepted in saved Markdown. */
export const DOCUMENT_MEDIA_VERSION = 1 as const;

/** Supported inline prose media presentations. */
export type DocumentMediaKind = 'video' | 'audio' | 'file';

/** Authored metadata belonging to one inline video, audio, or file attachment block. */
export interface DocumentMedia {
  /** Serialized block format version. */
  readonly version: typeof DOCUMENT_MEDIA_VERSION;
  /** Which inline presentation the renderer uses. */
  readonly kind: DocumentMediaKind;
  /** Application-relative URL serving the uploaded bytes. */
  readonly src: string;
  /** Original display filename shown on file cards and accessible labels. */
  readonly fileName: string;
  /** Validated MIME type stored at upload time. */
  readonly mimeType: string;
  /** File byte size for card metadata. */
  readonly byteSize: number;
  /** Optional visible caption below the player or file card. */
  readonly caption?: string;
}

const MEDIA_PATTERN =
  /^<figure data-docket-media="1" data-media-kind="(video|audio|file)" data-mime="([^"]*)" data-size="([0-9]+)">\n<a href="([^"]*)">([^<]*)<\/a>(?:\n<figcaption>([^<]*)<\/figcaption>)?\n<\/figure>$/;

/** Serialize one version 1 media block into Docket's restricted semantic HTML block. */
export function serializeDocumentMedia(media: DocumentMedia): string {
  assertSafeMedia(media);
  const caption = media.caption?.trim()
    ? `\n<figcaption>${escapeHtml(media.caption.trim())}</figcaption>`
    : '';
  return [
    `<figure data-docket-media="1" data-media-kind="${media.kind}" data-mime="${escapeHtml(media.mimeType)}" data-size="${String(Math.max(0, Math.floor(media.byteSize)))}">`,
    `<a href="${escapeHtml(media.src)}">${escapeHtml(media.fileName)}</a>${caption}`,
    '</figure>',
  ].join('\n');
}

/** Parse one exact Docket media block, or return null for malformed or arbitrary HTML. */
export function parseDocumentMediaHtml(html: string): DocumentMedia | null {
  const trimmed = html.trim();
  const match = MEDIA_PATTERN.exec(trimmed);
  if (!match) return null;
  const [, kind, encodedMime, sizeRaw, encodedSrc, encodedName, encodedCaption] = match;
  if (kind !== 'video' && kind !== 'audio' && kind !== 'file') return null;
  const media: DocumentMedia = {
    version: DOCUMENT_MEDIA_VERSION,
    kind,
    src: decodeEditorEntities(encodedSrc ?? ''),
    fileName: decodeEditorEntities(encodedName ?? ''),
    mimeType: decodeEditorEntities(encodedMime ?? ''),
    byteSize: Number(sizeRaw ?? '0'),
    ...(encodedCaption ? { caption: decodeEditorEntities(encodedCaption) } : {}),
  };
  try {
    assertSafeMedia(media);
    return serializeDocumentMedia(media) === trimmed ? media : null;
  } catch {
    return null;
  }
}

/** Every Docket media block in a Markdown document, in source order. */
export function extractDocumentMedia(markdown: string): readonly DocumentMedia[] {
  const found: DocumentMedia[] = [];
  void marked.walkTokens(new Lexer().lex(markdown), (token) => {
    if (token.type !== 'html') return;
    const media = parseDocumentMediaHtml(token.raw);
    if (media) found.push(media);
  });
  return found;
}

/** Flatten one media block into plain text for search, digests, exports, and MCP reads. */
export function documentMediaPlainText(media: DocumentMedia): string {
  const label = media.caption?.trim()
    ? `${media.fileName} — ${media.caption.trim()}`
    : media.fileName;
  return label.trim();
}

/** Extract the media row id from a private Docket document-media URL. */
export function documentMediaIdFromSource(src: string): string | null {
  return /^\/v1\/orgs\/[^/?#]+\/document-media\/([^/?#]+)(?:[?#].*)?$/.exec(src)?.[1] ?? null;
}

/** Infer the prose media presentation from a validated MIME type. */
export function mediaKindForMimeType(mimeType: string): DocumentMediaKind {
  const lower = mimeType.toLowerCase();
  if (/^video\/(?:mp4|webm|ogg)$/.test(lower)) return 'video';
  if (/^audio\/(?:mpeg|mp4|ogg|wav|webm)$/.test(lower)) return 'audio';
  return 'file';
}

function escapeHtml(value: string): string {
  return value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function assertSafeMedia(media: DocumentMedia): void {
  if (!media.src.startsWith('/') || media.src.startsWith('//')) {
    throw new Error('Document media URLs must be application-relative paths.');
  }
  if (!Number.isFinite(media.byteSize) || media.byteSize < 0) {
    throw new Error('Document media byte size must be a non-negative number.');
  }
}
