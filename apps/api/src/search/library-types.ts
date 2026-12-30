/** `@docket/api` — what kind of Library item a file or link counts as. */
import type { LibraryType } from '../contracts/library';

/** Resource types a provider reports for something a person reads as a document. */
const DOCUMENT_RESOURCE_TYPES: readonly string[] = ['document', 'pdf'];

/** File types people read as a document, as opposed to a sheet, a deck, an image or data. */
const DOCUMENT_MIME_TYPES: readonly string[] = [
  'application/pdf',
  'application/msword',
  'application/rtf',
  'application/vnd.google-apps.document',
  'application/vnd.oasis.opendocument.text',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'text/markdown',
  'text/plain',
  'text/rtf',
  'text/vnd.mermaid',
  'text/x-mermaid',
];

/** Whether a MIME type names a document, ignoring parameters such as `charset`. */
function isDocumentMimeType(mimeType: string | null | undefined): boolean {
  const [type = ''] = (mimeType ?? '').toLowerCase().split(';');
  return DOCUMENT_MIME_TYPES.includes(type.trim());
}

/** The columns that decide an attachment's Library types. */
export interface AttachmentTypeSource {
  readonly subjectType: string;
  readonly mimeType?: string | null | undefined;
}

/**
 * The Library types of an attachment.
 *
 * @remarks
 * A file posted with a comment or an update is a deliverable: someone handed it over as the result
 * of the work, instead of adding it for reference.
 *
 * @param row - The attachment's parent and file type.
 * @returns every type the item is found under, broadest first.
 */
export function attachmentLibraryTypes(row: AttachmentTypeSource): LibraryType[] {
  const types: LibraryType[] = ['attachment'];
  if (row.subjectType === 'comment' || row.subjectType === 'update') types.push('deliverable');
  if (isDocumentMimeType(row.mimeType)) types.push('document');
  return types;
}

/** The columns that decide a link's Library types. */
export interface LinkTypeSource {
  readonly resourceType: string;
  readonly mimeType: string | null;
}

/**
 * The Library types of a link.
 *
 * @param row - What the link's provider says it points at.
 * @returns every type the item is found under, broadest first.
 */
export function linkLibraryTypes(row: LinkTypeSource): LibraryType[] {
  const document =
    DOCUMENT_RESOURCE_TYPES.includes(row.resourceType) || isDocumentMimeType(row.mimeType);
  return document ? ['external_resource', 'document'] : ['external_resource'];
}
