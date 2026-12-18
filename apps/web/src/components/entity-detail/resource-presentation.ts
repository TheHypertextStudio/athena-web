/** Display rules every Resources tab shares, whatever kind of work holds the resource. */
import { canonicalizeResourceUrl } from '@docket/connections/resource-contract';
import type { AttachmentOut, ResourcePurpose } from '@docket/work/attachment-contract';
import { formatBytes } from '@docket/ui';
import { Calendar, FileText, Link as LinkIcon, Mail } from '@docket/ui/icons';

/** Person-facing names for what a resource is for. */
export const PURPOSE_LABEL: Readonly<Record<ResourcePurpose, string>> = {
  guidance: 'Guidance',
  decision: 'Decision',
  reference: 'Reference material',
  question: 'Open question',
};

/** Purposes in the order the picker offers them. */
export const PURPOSES: readonly ResourcePurpose[] = [
  'reference',
  'guidance',
  'decision',
  'question',
];

/** How one resource reads in a row. */
export interface ResourcePresentation {
  readonly label: string;
  readonly detail: string | null;
  readonly Icon: typeof LinkIcon;
}

function metadataString(resource: AttachmentOut, field: string): string | null {
  const value = resource.metadata?.[field];
  return typeof value === 'string' ? value : null;
}

function fileDetail(resource: AttachmentOut): string | null {
  const parts = [
    resource.fileName === resource.title ? null : resource.fileName,
    resource.byteSize === null ? null : formatBytes(resource.byteSize),
  ].filter((part): part is string => Boolean(part));
  return parts.length > 0 ? parts.join(' · ') : null;
}

/** Copy and an icon for one attachment kind, without treating provider context as a plain link. */
export function attachmentPresentation(resource: AttachmentOut): ResourcePresentation {
  switch (resource.kind) {
    case 'email':
      return {
        label: 'Email',
        detail: metadataString(resource, 'sender') ?? metadataString(resource, 'fromName'),
        Icon: Mail,
      };
    case 'athena_email':
      return {
        label: 'Email',
        detail: metadataString(resource, 'fromName') ?? metadataString(resource, 'fromAddress'),
        Icon: Mail,
      };
    case 'calendar_event':
      return {
        label: 'Calendar',
        detail: metadataString(resource, 'startsAt') ?? metadataString(resource, 'calendarTitle'),
        Icon: Calendar,
      };
    case 'file':
      return { label: 'File', detail: fileDetail(resource), Icon: FileText };
    case 'url':
      return { label: 'Link', detail: null, Icon: LinkIcon };
  }
}

const IMAGE_TYPES: ReadonlySet<string> = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'image/gif',
  'image/avif',
]);

/** How a file opens: in the image viewer, in the browser's PDF viewer, or as a download. */
export type FileViewer = 'image' | 'pdf' | 'download';

/** The viewer a stored file opens in; the API serves only these types inline. */
export function fileViewer(resource: AttachmentOut): FileViewer {
  const type = (resource.mimeType ?? '').toLowerCase();
  if (IMAGE_TYPES.has(type)) return 'image';
  if (type === 'application/pdf') return 'pdf';
  return 'download';
}

/** The canonical identity of a link resource, when it has one. */
export function canonicalUrlKey(url: string | null | undefined): string | undefined {
  if (!url) return undefined;
  return canonicalizeResourceUrl(url)?.canonicalUrl;
}

/** Every canonical link already listed, so mentions and copies of it are not shown twice. */
export function listedUrlKeys(resources: readonly AttachmentOut[]): ReadonlySet<string> {
  const keys = new Set<string>();
  for (const resource of resources) {
    if (resource.kind !== 'url') continue;
    const key = canonicalUrlKey(resource.url);
    if (key !== undefined) keys.add(key);
  }
  return keys;
}

/**
 * Keep one row per canonical link, dropping links an earlier list already shows.
 *
 * @param resources - The rows to show.
 * @param shown - Canonical links listed above these rows.
 */
export function distinctResources(
  resources: readonly AttachmentOut[],
  shown: ReadonlySet<string> = new Set(),
): readonly AttachmentOut[] {
  const seen = new Set(shown);
  return resources.filter((resource) => {
    if (resource.kind !== 'url') return true;
    const key = canonicalUrlKey(resource.url);
    if (key === undefined) return true;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
