/** `@docket/api` — the words inside an uploaded file, for the search index. */
import type { attachment } from '@docket/db';
import { extractSpreadsheetText } from '@docket/markdown-tree/office';
import { strFromU8, unzipSync } from 'fflate';
import { extractText, getDocumentProxy } from 'unpdf';

import { readAttachmentFile } from '../content/attachment-file';

/** The most characters of one file the index keeps; the opening pages carry the most. */
export const INDEXED_TEXT_LIMIT = 50_000;
/** A file inside an Office document larger than this is not unpacked. */
const MAX_PART_BYTES = 20 * 1024 * 1024;
/** A larger upload is found by its name only. */
const MAX_READ_BYTES = 25 * 1024 * 1024;
/** Fewer characters than a page usually holds, so reading `limit / this` pages fills `limit`. */
const SPARSE_PAGE_CHARS = 500;

const PLAIN_TEXT = /^(text\/|application\/(json|xml|x-yaml|yaml|x-ndjson)\b)/;
const MARKDOWN_EXT = /\.(?:md|markdown|mdx)$/i;
const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
/** The parts of each non-spreadsheet Office format that hold its words. */
const OFFICE_PARTS: Readonly<Record<string, RegExp>> = {
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    /^word\/(document|footnotes|endnotes)\.xml$/,
  'application/vnd.openxmlformats-officedocument.presentationml.presentation':
    /^ppt\/(slides|notesSlides)\/[^/]+\.xml$/,
};
const XML_ENTITIES: Readonly<Record<string, string>> = {
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&quot;': '"',
  '&apos;': "'",
};

/** The words of Office markup: one line per paragraph or cell, tags removed. */
function officeMarkupText(xml: string): string {
  return xml
    .replace(/<\/(?:w:p|a:p|si)>/g, '\n')
    .replace(/<[^>]*>/g, '')
    .replace(/&(?:amp|lt|gt|quot|apos);/g, (entity) => XML_ENTITIES[entity] ?? entity);
}

function officeText(bytes: Uint8Array, parts: RegExp): string {
  const files = unzipSync(bytes, {
    filter: (file) => parts.test(file.name) && file.originalSize <= MAX_PART_BYTES,
  });
  return Object.values(files)
    .map((part) => officeMarkupText(strFromU8(part)))
    .join('\n');
}

async function pdfText(bytes: Uint8Array, limit: number): Promise<string> {
  // The reader takes ownership of the buffer it is given, so it gets its own copy.
  const pdf = await getDocumentProxy(bytes.slice());
  const pageCount = Math.min(pdf.numPages, Math.ceil(limit / SPARSE_PAGE_CHARS));
  const pages = Array.from({ length: pageCount }, (_, i) => i + 1);
  const { text } = await extractText(pdf, { pages, mergePages: true });
  return text;
}

async function fileText(
  bytes: Uint8Array,
  mimeType: string,
  fileName: string,
  limit: number,
): Promise<string | null> {
  if (PLAIN_TEXT.test(mimeType) || MARKDOWN_EXT.test(fileName)) {
    return new TextDecoder().decode(bytes);
  }
  if (mimeType === 'application/pdf') return pdfText(bytes, limit);
  if (mimeType === XLSX_MIME) return extractSpreadsheetText(bytes, MAX_PART_BYTES);
  const parts = OFFICE_PARTS[mimeType];
  return parts ? officeText(bytes, parts) : null;
}

/**
 * The words inside an uploaded file.
 *
 * @remarks
 * Reads plain text, PDF, Word, Excel and PowerPoint. A scanned PDF has no words to read. A damaged
 * or locked file reads as having none, so it is still found by its name.
 *
 * @param row - The attachment to read.
 * @param limit - The most characters to return, counted from the start of the file.
 * @returns the text, or null when the file has none.
 */
export async function attachmentText(
  row: typeof attachment.$inferSelect,
  limit: number = INDEXED_TEXT_LIMIT,
): Promise<string | null> {
  const file = await readAttachmentFile(row, MAX_READ_BYTES);
  if (file.status !== 'available') return null;
  let text: string | null;
  try {
    text = await fileText(
      file.bytes,
      (row.mimeType ?? '').toLowerCase(),
      row.fileName ?? '',
      limit,
    );
  } catch {
    return null;
  }
  // Postgres text cannot hold NUL, which binary files mislabeled as text contain.
  const words = text?.replaceAll('\0', '').trim() ?? '';
  return words === '' ? null : words.slice(0, limit);
}
