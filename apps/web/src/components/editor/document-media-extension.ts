'use client';

/** Tiptap block node for inline uploaded video, audio, and downloadable file cards. */
import { mergeAttributes, Node, type JSONContent, type NodeViewRenderer } from '@tiptap/core';
import type { MarkdownParseResult, MarkdownToken } from '@tiptap/core';

import {
  mediaKindForMimeType,
  parseDocumentMediaHtml,
  serializeDocumentMedia,
  type DocumentMedia,
  type DocumentMediaKind,
} from '@docket/markdown-tree';

/** ProseMirror node name used by the editor and slash commands. */
export const DOCUMENT_MEDIA_NODE = 'documentMedia';

/** Transient upload status tracked only in the live editor document. */
export type DocumentMediaStatus = 'ready' | 'uploading' | 'failed';

/** Typed attribute contract for one document-media node. */
export interface DocumentMediaAttributes {
  readonly kind: DocumentMediaKind;
  readonly src: string;
  readonly fileName: string;
  readonly mimeType: string;
  readonly byteSize: number;
  readonly caption: string;
  readonly status: DocumentMediaStatus;
  readonly uploadId: string;
}

/** Convert a ProseMirror attribute bag into {@link DocumentMediaAttributes}. */
export function readDocumentMediaAttributes(attrs: AttributeBag): DocumentMediaAttributes {
  const kind = attrs['kind'];
  const status = attrs['status'];
  const byteSize = attrs['byteSize'];
  return {
    kind: kind === 'video' || kind === 'audio' ? kind : 'file',
    src: typeof attrs['src'] === 'string' ? attrs['src'] : '',
    fileName: typeof attrs['fileName'] === 'string' ? attrs['fileName'] : 'file',
    mimeType:
      typeof attrs['mimeType'] === 'string' ? attrs['mimeType'] : 'application/octet-stream',
    byteSize: typeof byteSize === 'number' && Number.isFinite(byteSize) ? byteSize : 0,
    caption: typeof attrs['caption'] === 'string' ? attrs['caption'] : '',
    status: status === 'uploading' || status === 'failed' ? status : 'ready',
    uploadId: typeof attrs['uploadId'] === 'string' ? attrs['uploadId'] : '',
  };
}
/** Options supplied to {@link createDocumentMediaExtension}. */
export interface DocumentMediaExtensionOptions {
  readonly nodeView?: NodeViewRenderer;
}

/** Create the inline document-media block node with portable semantic Markdown round-tripping. */
export function createDocumentMediaExtension(options: DocumentMediaExtensionOptions = {}) {
  return Node.create({
    name: DOCUMENT_MEDIA_NODE,
    group: 'block',
    atom: true,
    selectable: true,
    draggable: true,
    defining: true,
    markdownTokenName: DOCUMENT_MEDIA_NODE,

    addAttributes() {
      return {
        kind: { default: 'file' },
        src: { default: '' },
        fileName: { default: 'file' },
        mimeType: { default: 'application/octet-stream' },
        byteSize: { default: 0 },
        caption: { default: '' },
        status: { default: 'ready', rendered: false },
        uploadId: { default: '', rendered: false },
      };
    },

    renderHTML({ node, HTMLAttributes }) {
      const attrs = readDocumentMediaAttributes(node.attrs);
      return [
        'figure',
        mergeAttributes(HTMLAttributes, {
          'data-docket-media': '1',
          'data-media-kind': attrs.kind,
          'data-mime': attrs.mimeType,
          'data-size': String(attrs.byteSize),
        }),
        ['a', { href: attrs.src }, attrs.fileName],
        ...(attrs.caption ? [['figcaption', {}, attrs.caption]] : []),
      ];
    },

    addNodeView() {
      return options.nodeView ?? null;
    },

    markdownTokenizer: {
      name: DOCUMENT_MEDIA_NODE,
      level: 'block',
      start: (src: string) => src.indexOf('<figure data-docket-media="1"'),
      tokenize: (src: string) => tokenizeMedia(src),
    },

    parseMarkdown(token: MediaMarkdownToken, helpers): MarkdownParseResult {
      if (!token.media) return [];
      return helpers.createNode(DOCUMENT_MEDIA_NODE, {
        kind: token.media.kind,
        src: token.media.src,
        fileName: token.media.fileName,
        mimeType: token.media.mimeType,
        byteSize: token.media.byteSize,
        caption: token.media.caption ?? '',
        status: 'ready',
        uploadId: '',
      });
    },

    renderMarkdown(node: JSONContent) {
      const attrs = readDocumentMediaAttributes(node.attrs ?? {});
      if (!attrs.src) return '';
      return serializeDocumentMedia({
        version: 1,
        kind: attrs.kind,
        src: attrs.src,
        fileName: attrs.fileName,
        mimeType: attrs.mimeType,
        byteSize: attrs.byteSize,
        ...(attrs.caption.trim() ? { caption: attrs.caption.trim() } : {}),
      });
    },
  });
}

/** Build a pending editor node for one newly chosen video, audio, or file upload. */
export function pendingDocumentMedia(file: File, uploadId: string): JSONContent {
  const mimeType = file.type || 'application/octet-stream';
  return {
    type: DOCUMENT_MEDIA_NODE,
    attrs: {
      kind: mediaKindForMimeType(mimeType),
      src: '',
      fileName: file.name,
      mimeType,
      byteSize: file.size,
      caption: '',
      status: 'uploading',
      uploadId,
    },
  };
}

type AttributeBag = Readonly<Record<string, unknown>>;

type MediaMarkdownToken = MarkdownToken & { readonly media?: DocumentMedia };

function tokenizeMedia(src: string): MarkdownToken | undefined {
  const end = src.indexOf('</figure>');
  if (end < 0) return undefined;
  const candidate = src.slice(0, end + '</figure>'.length);
  const media = parseDocumentMediaHtml(candidate);
  const newline = src[candidate.length] === '\n' ? '\n' : '';
  if (!media) return undefined;
  return { type: DOCUMENT_MEDIA_NODE, raw: `${candidate}${newline}`, media };
}
