import { db, externalResource } from '@docket/db';
import { and, eq, isNull } from 'drizzle-orm';

import { NotFoundError } from '../error';
import { assertProductCapability } from '../product-capability';
import type { LibraryDetail, LibraryItemOut, LibraryRef } from '../contracts/library';
import { attachmentText } from '../search/attachment-text';
import { loadVisibleDocuments, type SearchCaller } from '../search/query';
import { usedInForPage } from '../search/query-lookups';
import { filterVisibleRows, resolveCallerAccess } from '../search/query-visibility';
import type { ScoredRow } from '../search/query-types';
import {
  loadReadableAttachment,
  MAX_ATTACHMENT_BYTES,
  readAttachmentFile,
} from './attachment-file';
import { loadInboundReferences } from './entity-references';
import { toExternalResourceOut } from './resource-view';
import {
  libraryUri,
  scoreLibrarySource,
  summarizeLibraryResource,
  type LibrarySource,
} from './library-source';

/** Where a read comes from. An outside agent also needs the workspace's MCP product. */
type LibrarySurface = 'app' | 'mcp';

/** Load current source and reapply the Library visibility policy without depending on index freshness. */
async function currentResource(
  caller: SearchCaller,
  ref: LibraryRef,
  surface: LibrarySurface = 'mcp',
): Promise<{ source: LibrarySource; scored: ScoredRow }> {
  const accesses = await resolveCallerAccess(caller);
  const access = accesses.find((item) => item.organizationId === ref.orgId);
  if (!access) throw new NotFoundError();
  if (surface === 'mcp') await assertProductCapability(ref.orgId, 'mcp');
  let source: LibrarySource | undefined;
  if (ref.kind === 'attachment') {
    source = await loadReadableAttachment(ref.orgId, access.actorId, ref.id);
  } else {
    [source] = await db
      .select()
      .from(externalResource)
      .where(
        and(
          eq(externalResource.id, ref.id),
          eq(externalResource.organizationId, ref.orgId),
          isNull(externalResource.archivedAt),
        ),
      )
      .limit(1);
  }
  if (!source) throw new NotFoundError();
  const scored = await scoreLibrarySource(ref, source);
  const visible = await filterVisibleRows([scored.row], {
    ownerUserId: caller.kind === 'user' ? caller.userId : null,
    accessByOrg: new Map(accesses.map((item) => [item.organizationId, item])),
  });
  if (visible.rows.length === 0) throw new NotFoundError();
  return { source, scored };
}

/** Load a current Library source for reuse after enforcing the normal Library visibility policy. */
export async function loadLibrarySource(
  caller: SearchCaller,
  ref: LibraryRef,
): Promise<LibrarySource> {
  return (await currentResource(caller, ref)).source;
}

/** Read current metadata, visible usage and explicit uploaded-content availability. */
export async function readLibraryResource(
  caller: SearchCaller,
  ref: LibraryRef,
): Promise<LibraryDetail> {
  const { source, scored } = await currentResource(caller, ref);
  const usedIn = await usedInForPage([scored], caller);
  const usedBy = await resourceUsage(caller, ref, source);
  const file =
    'blobKey' in source
      ? await readAttachmentFile(source, MAX_ATTACHMENT_BYTES)
      : { status: 'unsupported' as const };
  const content =
    file.status === 'available'
      ? {
          status: file.status,
          uri: libraryUri(ref, true),
          mimeType: source.mimeType ?? 'application/octet-stream',
        }
      : { status: file.status };
  return {
    ...summarizeLibraryResource(ref, source, [...(usedIn.get(scored.row.id) ?? [])]),
    usedBy,
    content,
  };
}

/** How much of a file's text its preview shows, in characters. */
const EXCERPT_LENGTH = 4000;

/**
 * Read one Library item for the app: its live metadata, where it is used, and its opening text.
 *
 * @param caller - The person looking at it.
 * @param ref - The item.
 * @throws {NotFoundError} When the item is gone or the caller cannot see it.
 */
export async function readLibraryItem(
  caller: SearchCaller,
  ref: LibraryRef,
): Promise<LibraryItemOut> {
  const { source, scored } = await currentResource(caller, ref, 'app');
  const [usedIn, usedBy, excerpt, page] = await Promise.all([
    usedInForPage([scored], caller),
    resourceUsage(caller, ref, source),
    'blobKey' in source ? attachmentText(source, EXCERPT_LENGTH) : null,
    linkedPage(source),
  ]);
  return {
    ...summarizeLibraryResource(ref, source, [...(usedIn.get(scored.row.id) ?? [])]),
    usedBy,
    excerpt,
    page,
  };
}

/**
 * The page a link attachment points to. Attaching a link already records the page and fetches its
 * title, summary and picture in the background, through the same guarded fetch as every other
 * unfurl, so reading it here makes no outbound request.
 */
async function linkedPage(source: LibrarySource): Promise<LibraryItemOut['page']> {
  if ('canonicalUrl' in source || source.kind !== 'url' || !source.externalResourceId) return null;
  const [row] = await db
    .select()
    .from(externalResource)
    .where(
      and(
        eq(externalResource.id, source.externalResourceId),
        eq(externalResource.organizationId, source.organizationId),
        isNull(externalResource.archivedAt),
      ),
    )
    .limit(1);
  return row ? toExternalResourceOut(row) : null;
}

async function resourceUsage(
  caller: SearchCaller,
  ref: LibraryRef,
  source: LibrarySource,
): Promise<LibraryDetail['usedBy']> {
  if ('canonicalUrl' in source) {
    return loadInboundReferences({
      caller,
      orgId: ref.orgId,
      targetKind: 'external_resource',
      targetId: ref.id,
    });
  }
  const documents = await loadVisibleDocuments({
    caller,
    orgId: ref.orgId,
    entityIds: [source.subjectId],
  });
  const subject = documents.find((row) => row.kind === source.subjectType);
  const href = subject?.route['href'];
  if (!subject || typeof href !== 'string') return { total: 0, groups: [] };
  return {
    total: 1,
    groups: [
      {
        subjectType: source.subjectType,
        items: [
          {
            subjectType: source.subjectType,
            subjectId: source.subjectId,
            title: subject.title,
            href,
          },
        ],
      },
    ],
  };
}

/** Read uploaded bytes after rechecking membership, source and subject visibility. */
export async function readLibraryContent(
  caller: SearchCaller,
  ref: LibraryRef,
): Promise<{ bytes: Uint8Array; mimeType: string }> {
  const { source } = await currentResource(caller, ref);
  if (!('blobKey' in source)) throw new NotFoundError();
  const file = await readAttachmentFile(source, MAX_ATTACHMENT_BYTES);
  if (file.status !== 'available') throw new NotFoundError();
  return { bytes: file.bytes, mimeType: source.mimeType ?? 'application/octet-stream' };
}
