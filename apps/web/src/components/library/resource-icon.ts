/** Canonical format and resource-kind icon resolution shared across Library, attachments, and prose. */
import type { AttachmentKind } from '@docket/work/attachment-contract';
import {
  Blueprint,
  Calendar,
  FileGeneric,
  FileImage,
  FilePdf,
  FilePresentation,
  FileSpreadsheet,
  FileText,
  FileVideo,
  Link as LinkIcon,
  type LucideIcon,
  Mail,
  MessageSquare,
  SoundWave,
} from '@docket/ui/icons';

import { RESOURCE_TYPE_ICON } from '@/components/mentions/mention-glyphs';

import type { LibraryItem } from './resource-item-data';

/** The icon for each kind of attachment when no narrower file format applies. */
export const ATTACHMENT_KIND_ICON: Readonly<Record<AttachmentKind, LucideIcon>> = {
  email: Mail,
  athena_email: Mail,
  calendar_event: Calendar,
  file: FileText,
  url: LinkIcon,
  slack_thread: MessageSquare,
};

/**
 * Pick a canonical file-format icon from a MIME type and/or filename extension.
 *
 * @param mimeType - Declared MIME type, if known.
 * @param fileName - Original filename or display title used for extension fallback.
 * @returns The matching `@docket/ui/icons` glyph, or `FileGeneric` when unrecognized.
 */
export function fileFormatIcon(
  mimeType: string | null | undefined,
  fileName?: string | null,
): LucideIcon {
  const mime = (mimeType ?? '').trim().toLowerCase();
  const name = (fileName ?? '').trim().toLowerCase();
  const match = FILE_ICON_RULES.find((rule) => matchesRule(rule, mime, name));
  return match ? match.icon : FileGeneric;
}

/**
 * Pick the canonical leading icon for one loaded Library item.
 *
 * @param item - The loaded Library record.
 * @returns The resource-type, file-format, or attachment-kind icon.
 */
export function libraryItemIcon(item: LibraryItem): LucideIcon {
  const { metadata } = item;
  if ('canonicalUrl' in metadata) return RESOURCE_TYPE_ICON[metadata.resourceType];
  if (metadata.kind === 'file') {
    return fileFormatIcon(metadata.mimeType, metadata.fileName ?? item.title);
  }
  return ATTACHMENT_KIND_ICON[metadata.kind];
}

interface FileIconRule {
  readonly icon: LucideIcon;
  readonly mimeTokens: readonly string[];
  readonly extensions: readonly string[];
}

const FILE_ICON_RULES: readonly FileIconRule[] = [
  {
    icon: FilePdf,
    mimeTokens: ['application/pdf'],
    extensions: ['.pdf'],
  },
  {
    icon: FilePresentation,
    mimeTokens: ['presentationml', 'powerpoint'],
    extensions: ['.pptx', '.ppt', '.key'],
  },
  {
    icon: FileSpreadsheet,
    mimeTokens: ['spreadsheetml', 'excel', 'text/csv', 'text/tab-separated-values'],
    extensions: ['.xlsx', '.xls', '.csv', '.tsv'],
  },
  {
    icon: Blueprint,
    mimeTokens: ['text/vnd.mermaid', 'application/vnd.mermaid', 'text/x-mermaid'],
    extensions: ['.mmd', '.mermaid'],
  },
  {
    icon: FileText,
    mimeTokens: ['wordprocessingml', 'msword', 'text/markdown', 'text/x-markdown', 'text/plain'],
    extensions: ['.docx', '.doc', '.md', '.markdown', '.mdx', '.txt', '.rtf'],
  },
  {
    icon: FileImage,
    mimeTokens: ['image/'],
    extensions: ['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg', '.avif'],
  },
  {
    icon: FileVideo,
    mimeTokens: ['video/'],
    extensions: ['.mp4', '.mov', '.webm', '.mkv', '.ogv'],
  },
  {
    icon: SoundWave,
    mimeTokens: ['audio/'],
    extensions: ['.mp3', '.wav', '.m4a', '.ogg', '.flac', '.aac'],
  },
];

function matchesRule(rule: FileIconRule, mime: string, name: string): boolean {
  if (mime && rule.mimeTokens.some((token) => mime.includes(token))) return true;
  return Boolean(name) && rule.extensions.some((ext) => name.endsWith(ext));
}
