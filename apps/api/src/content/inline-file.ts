import type { attachment } from '@docket/db';
import { z } from 'zod';

/** Optional viewer request on a resource download; a download is the default. */
export const FileDispositionQuery = z.object({
  disposition: z
    .enum(['inline', 'attachment'])
    .optional()
    .describe(
      "'inline' opens a PDF or common image in the browser's viewer. Other files always download.",
    ),
});

const VIEWABLE_TYPES: ReadonlySet<string> = new Set([
  'application/pdf',
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

/** Whether a stored file type can open in the browser's own PDF or image viewer. */
export function viewableFileType(mimeType: string | null | undefined): boolean {
  return VIEWABLE_TYPES.has((mimeType ?? '').toLowerCase());
}

/**
 * Decide whether an authorized file may be served for viewing rather than as a download.
 *
 * @param row - The already-authorized attachment.
 * @param requested - The caller's requested disposition.
 * @returns `true` only for an inline request of a PDF or common raster image.
 */
export function inlineFileRequested(
  row: Pick<typeof attachment.$inferSelect, 'mimeType'>,
  requested: 'inline' | 'attachment' = 'attachment',
): boolean {
  // Active formats such as HTML and SVG never render on the application origin.
  return requested === 'inline' && viewableFileType(row.mimeType);
}
