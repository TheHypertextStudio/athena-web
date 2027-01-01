/** `@docket/api` — org-scoped prose media routes (`/v1/orgs/:orgId/document-media`). */
import { db, documentMedia, genId } from '@docket/db';
import { mediaKindForMimeType, type DocumentMediaKind } from '@docket/markdown-tree';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import { z } from 'zod';

import { getContainer } from '../container';
import { documentMediaResponse } from '../content/document-media-stream';
import type { AppEnv } from '../context';
import { NotFoundError } from '../error';
import { created, ok } from '../lib/ok';
import { apiDoc } from '../lib/openapi-route';
import { zForm, zParam } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';

/** Output metadata for one uploaded inline prose media block. */
export const DocumentMediaOut = z.object({
  id: z.string(),
  organizationId: z.string(),
  url: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  mediaKind: z.enum(['video', 'audio', 'file']),
  byteSize: z.number().int().nonnegative(),
  createdAt: z.string(),
});

/** Output shape for {@link DocumentMediaOut}. */
export type DocumentMediaOut = z.infer<typeof DocumentMediaOut>;

/** Max upload size for one prose media block (50 MiB). */
const MAX_DOCUMENT_MEDIA_BYTES = 50 * 1024 * 1024;
const MAX_DOCUMENT_MEDIA_MB = 50;

interface UploadedMediaFile {
  readonly name: string;
  readonly size: number;
  readonly type: string;
  arrayBuffer(): Promise<ArrayBuffer>;
}

const uploadForm = z.object({
  file: z
    .custom<UploadedMediaFile>((value) => value instanceof File, {
      message: 'Choose a file to upload.',
    })
    .refine((file) => file.size > 0, { message: 'The file is empty.' })
    .refine((file) => file.size <= MAX_DOCUMENT_MEDIA_BYTES, {
      message: `Choose a file up to ${String(MAX_DOCUMENT_MEDIA_MB)} MB.`,
    }),
});

const mediaParam = z.object({ mediaId: z.string().min(1) });

/** Routes for uploading and streaming inline prose video, audio, and file cards. */
const documentMediaRoutes = new Hono<AppEnv>()
  .post(
    '/',
    capabilityGuard('contribute'),
    apiDoc({
      status: 201,
      tag: 'Organizations',
      summary: 'Upload inline prose media',
      capability: 'contribute',
      response: DocumentMediaOut,
      description:
        'Upload a non-empty video, audio, or downloadable file (up to 50 MB) for inline placement inside a document. Safe video and audio types stream inline with Range support; all other files download with nosniff.',
    }),
    zForm(uploadForm),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { file } = c.req.valid('form');
      const mimeType = (file.type || 'application/octet-stream').toLowerCase();
      const mediaKind: DocumentMediaKind = mediaKindForMimeType(mimeType);
      const id = genId();
      const blobKey = `document-media/${orgId}/${id}`;
      const bytes = new Uint8Array(await file.arrayBuffer());
      const fileName = file.name.trim() || 'file';
      await getContainer().blob.put(blobKey, bytes, mimeType);
      let row: typeof documentMedia.$inferSelect | undefined;
      try {
        [row] = await db
          .insert(documentMedia)
          .values({
            id,
            organizationId: orgId,
            createdBy: actorId,
            blobKey,
            fileName,
            mimeType,
            mediaKind,
            byteSize: file.size,
          })
          .returning();
      } catch (error) {
        await getContainer()
          .blob.delete(blobKey)
          .catch(() => undefined);
        throw error;
      }
      if (!row) throw new Error('document media insert returned no row');
      return created(c, DocumentMediaOut, toOut(row));
    },
  )
  .get(
    '/:mediaId',
    apiDoc({
      tag: 'Organizations',
      summary: 'Stream inline prose media',
      description:
        'Stream an org-scoped inline video or audio file with Range support, or download a file card safely. Unknown or cross-tenant ids return 404.',
    }),
    zParam(mediaParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { mediaId } = c.req.valid('param');
      const [row] = await db
        .select()
        .from(documentMedia)
        .where(and(eq(documentMedia.id, mediaId), eq(documentMedia.organizationId, orgId)))
        .limit(1);
      if (!row) throw new NotFoundError('Media not found');
      return documentMediaResponse(row, c.req.header('Range'), 'private, max-age=3600');
    },
  )
  .delete(
    '/:mediaId',
    capabilityGuard('contribute'),
    apiDoc({
      tag: 'Organizations',
      summary: 'Delete inline prose media',
      capability: 'contribute',
      response: z.object({ id: z.string(), removed: z.literal(true) }),
      description: 'Delete an uploaded prose media blob and record from this workspace.',
    }),
    zParam(mediaParam),
    async (c) => {
      const { orgId } = c.get('actorCtx');
      const { mediaId } = c.req.valid('param');
      const [row] = await db
        .select()
        .from(documentMedia)
        .where(and(eq(documentMedia.id, mediaId), eq(documentMedia.organizationId, orgId)))
        .limit(1);
      if (!row) throw new NotFoundError('Media not found');
      await getContainer().blob.delete(row.blobKey);
      await db
        .delete(documentMedia)
        .where(and(eq(documentMedia.id, mediaId), eq(documentMedia.organizationId, orgId)));
      return ok(c, z.object({ id: z.string(), removed: z.literal(true) }), {
        id: row.id,
        removed: true,
      });
    },
  );

export default documentMediaRoutes;

function toOut(row: typeof documentMedia.$inferSelect): DocumentMediaOut {
  return {
    id: row.id,
    organizationId: row.organizationId,
    url: `/v1/orgs/${row.organizationId}/document-media/${row.id}`,
    fileName: row.fileName,
    mimeType: row.mimeType,
    mediaKind: row.mediaKind as DocumentMediaKind,
    byteSize: row.byteSize,
    createdAt: row.createdAt.toISOString(),
  };
}
