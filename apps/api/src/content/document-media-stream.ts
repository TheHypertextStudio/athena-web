/** Streams one stored prose media file, for the signed-in route and for published briefs. */
import { createHash } from 'node:crypto';

import type { BlobRange } from '@docket/blob-store';
import type { documentMedia } from '@docket/db';
import { mediaKindForMimeType } from '@docket/markdown-tree';

import { getContainer } from '../container';
import { NotFoundError } from '../error';

/**
 * Answer a media request, honouring a single byte range so a player can seek.
 *
 * @remarks
 * Only the video and audio types a browser plays are served inline. Everything else downloads as
 * opaque bytes, and `nosniff` plus a sandboxing policy hold the browser to that.
 *
 * @param row - The stored media row the caller has already authorized.
 * @param rangeHeader - The request's `Range` header, when it sent one.
 * @param cacheControl - How long this answer may be kept, which differs by audience.
 * @throws {NotFoundError} When the stored bytes are gone.
 */
export async function documentMediaResponse(
  row: typeof documentMedia.$inferSelect,
  rangeHeader: string | undefined,
  cacheControl: string,
): Promise<Response> {
  const blob = getContainer().blob;
  const meta = await blob.transfer.stat(row.blobKey);
  if (!meta) throw new NotFoundError('Media is no longer available.');
  const inline = mediaKindForMimeType(row.mimeType) !== 'file';
  const range = rangeHeader ? parseRange(rangeHeader, meta.byteSize) : undefined;
  const headers = new Headers({
    'Content-Type': inline ? row.mimeType : 'application/octet-stream',
    'Content-Disposition': `${inline ? 'inline' : 'attachment'}; filename*=UTF-8''${encodeURIComponent(row.fileName)}`,
    'X-Content-Type-Options': 'nosniff',
    'Accept-Ranges': 'bytes',
    'Cache-Control': cacheControl,
    'Content-Security-Policy': "sandbox; default-src 'none'; media-src 'self'",
    ETag: `"${createHash('sha256').update(`${row.id}:${meta.generation}:${meta.byteSize}`).digest('hex')}"`,
  });
  if (range === null) {
    headers.set('Content-Range', `bytes */${meta.byteSize}`);
    return new Response(null, { status: 416, headers });
  }
  if (range) headers.set('Content-Range', `bytes ${range.start}-${range.end}/${meta.byteSize}`);
  headers.set('Content-Length', String(range ? range.end - range.start + 1 : meta.byteSize));
  return new Response(await blob.transfer.stream(row.blobKey, range), {
    status: range ? 206 : 200,
    headers,
  });
}

function parseRange(value: string, size: number): BlobRange | null {
  const match = /^bytes=(\d*)-(\d*)$/u.exec(value);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(size - 1, Number(match[2])) : size - 1;
  if (
    !Number.isSafeInteger(start) ||
    !Number.isSafeInteger(end) ||
    start < 0 ||
    start > end ||
    start >= size
  ) {
    return null;
  }
  return { start, end };
}
