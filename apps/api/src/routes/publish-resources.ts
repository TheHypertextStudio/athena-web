/** Helpers for public brief mention rewriting and explicitly opted-in resources. */
import {
  attachment,
  db,
  documentImage,
  documentMedia,
  externalResource,
  publication,
  publicationResource,
} from '@docket/db';
import {
  documentImageIdFromSource,
  documentMediaIdFromSource,
  extractDocumentFigures,
  extractDocumentMedia,
  mediaKindForMimeType,
} from '@docket/markdown-tree';
import type {
  PublicationResourceRef,
  PublicationSubjectKind,
  PublicBriefResource,
} from '@docket/work/publish-contract';
import { and, eq, inArray, isNotNull, isNull } from 'drizzle-orm';

import { NotFoundError } from '../error';

/** Target work record owned by a publication. */
export interface PublicationSubjectRef {
  readonly subjectKind: PublicationSubjectKind;
  readonly subjectId: string;
}

/** Context describing the live publication currently being projected. */
export interface LiveBriefContext {
  readonly publicationId: string;
  readonly organizationId: string;
  readonly subjectKind: PublicationSubjectKind;
  readonly subjectId: string;
  readonly slug: string;
  readonly workspaceSlug: string;
  readonly isCustomDomain: boolean;
  readonly customDomainHost?: string | undefined;
}

const INTERNAL_MENTION_RE =
  /\[([^\]]+)\]\((\/orgs\/([^/)\s]+)\/(initiatives|programs|projects|tasks)\/([^/)\s?#]+)(?:[?#][^)\s]*)?)(?:\s+"[^"]*")?\)/g;

const PATH_TO_SUBJECT: Readonly<Record<string, PublicationSubjectKind>> = {
  initiatives: 'initiative',
  programs: 'program',
  projects: 'project',
};

/** Rewrite mentions and load opted-in resources for one resolved public brief. */
export async function enrichPublicBrief(
  description: string | null,
  context: LiveBriefContext,
): Promise<{ description: string | null; resources: PublicBriefResource[] }> {
  const [rewritten, resources] = await Promise.all([
    rewriteBriefMentions(description, context),
    loadPublicBriefResources(context),
  ]);
  return { description: rewritten, resources };
}

/** Rewrite internal `/orgs/:orgId/...` mention links inside a brief's Markdown description. */
export async function rewriteBriefMentions(
  description: string | null,
  context: Pick<LiveBriefContext, 'organizationId' | 'workspaceSlug' | 'isCustomDomain'>,
): Promise<string | null> {
  if (!description) return description;
  const targets = collectMentionTargets(description, context.organizationId);
  const published = await loadPublishedSiblingSlugs(context.organizationId, targets);
  return description.replace(INTERNAL_MENTION_RE, (...args: string[]) => {
    const [, label = '', , orgId = '', segment = '', entityId = ''] = args;
    if (orgId !== context.organizationId) return label;
    const subjectKind = PATH_TO_SUBJECT[segment];
    if (!subjectKind) return label;
    const siblingSlug = published.get(`${subjectKind}:${entityId}`);
    if (!siblingSlug) return label;
    const href = context.isCustomDomain
      ? `/${encodeURIComponent(siblingSlug)}`
      : `/briefs/${encodeURIComponent(context.workspaceSlug)}/${encodeURIComponent(siblingSlug)}`;
    return `[${label}](${href})`;
  });
}

/** Verify an image is still referenced by a live brief and return its blob metadata. */
export async function requireLiveBriefImage(
  organizationId: string,
  description: string | null,
  imageId: string,
): Promise<{ blobKey: string; mimeType: string }> {
  const referenced = extractDocumentFigures(description ?? '').some(
    (figure) => documentImageIdFromSource(figure.src) === imageId,
  );
  if (!referenced) throw new NotFoundError('Brief not found');
  const rows = await db
    .select({ blobKey: documentImage.blobKey, mimeType: documentImage.mimeType })
    .from(documentImage)
    .where(and(eq(documentImage.id, imageId), eq(documentImage.organizationId, organizationId)))
    .limit(1);
  const image = rows[0];
  if (!image) throw new NotFoundError('Brief not found');
  return image;
}

/**
 * Verify a video or audio file is still in a live brief and return its stored row.
 *
 * @remarks
 * Only playable types pass. A file card in the description stays private, because publishing a
 * brief publishes what a reader sees in it, not the files it links to.
 *
 * @throws {NotFoundError} When the brief no longer shows this file or it is not playable.
 */
export async function requireLiveBriefMedia(
  organizationId: string,
  description: string | null,
  mediaId: string,
): Promise<typeof documentMedia.$inferSelect> {
  const referenced = extractDocumentMedia(description ?? '').some(
    (media) => documentMediaIdFromSource(media.src) === mediaId,
  );
  if (!referenced) throw new NotFoundError('Brief not found');
  const [row] = await db
    .select()
    .from(documentMedia)
    .where(and(eq(documentMedia.id, mediaId), eq(documentMedia.organizationId, organizationId)))
    .limit(1);
  if (!row || mediaKindForMimeType(row.mimeType) === 'file') {
    throw new NotFoundError('Brief not found');
  }
  return row;
}

/** Load only the resources explicitly opted into this live publication. */
export async function loadPublicBriefResources(
  context: LiveBriefContext,
): Promise<PublicBriefResource[]> {
  const opted = await db
    .select()
    .from(publicationResource)
    .where(
      and(
        eq(publicationResource.organizationId, context.organizationId),
        eq(publicationResource.publicationId, context.publicationId),
      ),
    );
  if (opted.length === 0) return [];
  const fileIds = opted.filter((r) => r.resourceKind === 'attachment').map((r) => r.resourceId);
  const linkIds = opted
    .filter((r) => r.resourceKind === 'external_resource')
    .map((r) => r.resourceId);
  const [files, links] = await Promise.all([
    loadOptedAttachments(context, fileIds),
    loadOptedLinks(context.organizationId, linkIds),
  ]);
  return [...files, ...links];
}

/** Authorize one anonymous file read against a live publication's opt-in selection. */
export async function requireOptedBriefAttachment(
  context: Pick<LiveBriefContext, 'publicationId' | 'organizationId' | 'subjectKind' | 'subjectId'>,
  attachmentId: string,
): Promise<typeof attachment.$inferSelect> {
  const [opted] = await db
    .select({ id: publicationResource.id })
    .from(publicationResource)
    .where(
      and(
        eq(publicationResource.organizationId, context.organizationId),
        eq(publicationResource.publicationId, context.publicationId),
        eq(publicationResource.resourceKind, 'attachment'),
        eq(publicationResource.resourceId, attachmentId),
      ),
    )
    .limit(1);
  if (!opted) throw new NotFoundError('Brief not found');

  const [row] = await db
    .select()
    .from(attachment)
    .where(
      and(
        eq(attachment.organizationId, context.organizationId),
        eq(attachment.id, attachmentId),
        eq(attachment.subjectType, context.subjectKind),
        eq(attachment.subjectId, context.subjectId),
        eq(attachment.kind, 'file'),
        isNull(attachment.archivedAt),
      ),
    )
    .limit(1);
  if (!row) throw new NotFoundError('Brief not found');
  return row;
}

/** Load the stored opt-in resource refs for one publication management view. */
export async function loadIncludedResourceRefs(
  organizationId: string,
  publicationId: string,
): Promise<PublicationResourceRef[]> {
  const rows = await db
    .select({
      kind: publicationResource.resourceKind,
      id: publicationResource.resourceId,
    })
    .from(publicationResource)
    .where(
      and(
        eq(publicationResource.organizationId, organizationId),
        eq(publicationResource.publicationId, publicationId),
      ),
    );
  return rows.flatMap((row) =>
    row.kind === 'attachment' || row.kind === 'external_resource'
      ? [{ kind: row.kind, id: row.id }]
      : [],
  );
}

/** Replace the opt-in resource list for a publication after validating org and subject ownership. */
export async function replaceIncludedResources(
  organizationId: string,
  publicationId: string,
  subject: PublicationSubjectRef,
  refs: readonly PublicationResourceRef[],
  actorId: string,
): Promise<void> {
  const unique = dedupeRefs(refs);
  await validateIncludedRefs(organizationId, subject, unique);
  await db.transaction(async (tx) => {
    await tx
      .delete(publicationResource)
      .where(
        and(
          eq(publicationResource.organizationId, organizationId),
          eq(publicationResource.publicationId, publicationId),
        ),
      );
    if (unique.length === 0) return;
    await tx.insert(publicationResource).values(
      unique.map((ref) => ({
        organizationId,
        publicationId,
        resourceKind: ref.kind,
        resourceId: ref.id,
        createdBy: actorId,
      })),
    );
  });
}

function collectMentionTargets(description: string, orgId: string): string[] {
  const ids = new Set<string>();
  const pattern = new RegExp(INTERNAL_MENTION_RE.source, 'g');
  let match = pattern.exec(description);
  while (match !== null) {
    const [, , , targetOrgId, segment, entityId] = match;
    if (targetOrgId === orgId && segment && PATH_TO_SUBJECT[segment] && entityId) {
      ids.add(entityId);
    }
    match = pattern.exec(description);
  }
  return [...ids];
}

async function loadPublishedSiblingSlugs(
  organizationId: string,
  entityIds: readonly string[],
): Promise<Map<string, string>> {
  const map = new Map<string, string>();
  if (entityIds.length === 0) return map;
  const rows = await db
    .select({
      subjectKind: publication.subjectKind,
      subjectId: publication.subjectId,
      slug: publication.slug,
    })
    .from(publication)
    .where(
      and(
        eq(publication.organizationId, organizationId),
        inArray(publication.subjectId, [...entityIds]),
        isNotNull(publication.publishedAt),
      ),
    );
  for (const row of rows) map.set(`${row.subjectKind}:${row.subjectId}`, row.slug);
  return map;
}

async function loadOptedAttachments(
  context: LiveBriefContext,
  attachmentIds: readonly string[],
): Promise<PublicBriefResource[]> {
  if (attachmentIds.length === 0) return [];
  const rows = await db
    .select()
    .from(attachment)
    .where(
      and(
        eq(attachment.organizationId, context.organizationId),
        eq(attachment.subjectType, context.subjectKind),
        eq(attachment.subjectId, context.subjectId),
        inArray(attachment.kind, ['file', 'url']),
        inArray(attachment.id, [...attachmentIds]),
        isNull(attachment.archivedAt),
      ),
    );
  const out: PublicBriefResource[] = [];
  for (const row of rows) {
    const formatted = formatOptedAttachment(context, row);
    if (formatted) out.push(formatted);
  }
  return out;
}

function formatOptedAttachment(
  context: LiveBriefContext,
  row: typeof attachment.$inferSelect,
): PublicBriefResource | null {
  if (row.kind === 'file') {
    const extension = /\.([a-z0-9]{1,8})$/i.exec(row.fileName ?? '')?.[1]?.toUpperCase() ?? null;
    const customQuery = context.customDomainHost
      ? `?host=${encodeURIComponent(context.customDomainHost)}`
      : '';
    const href = context.isCustomDomain
      ? `/v1/public/briefs/domain/${encodeURIComponent(context.slug)}/resources/${encodeURIComponent(row.id)}${customQuery}`
      : `/v1/public/briefs/${encodeURIComponent(context.workspaceSlug)}/${encodeURIComponent(context.slug)}/resources/${encodeURIComponent(row.id)}`;
    return {
      kind: 'attachment',
      id: row.id,
      title: row.title,
      href,
      format: extension,
      byteSize: row.byteSize ?? null,
    };
  }
  if (row.kind === 'url' && row.url && /^https?:\/\//i.test(row.url)) {
    return {
      kind: 'attachment',
      id: row.id,
      title: row.title,
      href: row.url,
      format: linkHostLabel(row.url),
      byteSize: null,
    };
  }
  return null;
}

function linkHostLabel(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '') || 'Link';
  } catch {
    return 'Link';
  }
}

async function loadOptedLinks(
  organizationId: string,
  linkIds: readonly string[],
): Promise<PublicBriefResource[]> {
  if (linkIds.length === 0) return [];
  const rows = await db
    .select()
    .from(externalResource)
    .where(
      and(
        eq(externalResource.organizationId, organizationId),
        inArray(externalResource.id, [...linkIds]),
        isNull(externalResource.archivedAt),
      ),
    );
  return rows.map((row) => ({
    kind: 'external_resource',
    id: row.id,
    title: row.title ?? row.canonicalUrl.replace(/^https?:\/\/(?:www\.)?/, ''),
    href: row.canonicalUrl,
    format: row.siteName ?? row.provider,
    byteSize: null,
  }));
}

function dedupeRefs(refs: readonly PublicationResourceRef[]): PublicationResourceRef[] {
  const seen = new Set<string>();
  const out: PublicationResourceRef[] = [];
  for (const ref of refs) {
    const key = `${ref.kind}:${ref.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(ref);
  }
  return out;
}

async function validateIncludedRefs(
  organizationId: string,
  subject: PublicationSubjectRef,
  refs: readonly PublicationResourceRef[],
): Promise<void> {
  const fileIds = refs.filter((r) => r.kind === 'attachment').map((r) => r.id);
  const linkIds = refs.filter((r) => r.kind === 'external_resource').map((r) => r.id);
  if (fileIds.length > 0) {
    const rows = await db
      .select({ id: attachment.id })
      .from(attachment)
      .where(
        and(
          eq(attachment.organizationId, organizationId),
          eq(attachment.subjectType, subject.subjectKind),
          eq(attachment.subjectId, subject.subjectId),
          inArray(attachment.kind, ['file', 'url']),
          inArray(attachment.id, fileIds),
          isNull(attachment.archivedAt),
        ),
      );
    if (rows.length !== fileIds.length) throw new NotFoundError('Resource not found');
  }
  if (linkIds.length > 0) {
    const rows = await db
      .select({ id: externalResource.id })
      .from(externalResource)
      .where(
        and(
          eq(externalResource.organizationId, organizationId),
          inArray(externalResource.id, linkIds),
          isNull(externalResource.archivedAt),
        ),
      );
    if (rows.length !== linkIds.length) throw new NotFoundError('Resource not found');
  }
}
