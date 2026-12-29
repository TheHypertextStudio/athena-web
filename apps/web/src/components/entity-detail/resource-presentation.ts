/** Display rules every Resources tab shares, whatever kind of work holds the resource. */
import { canonicalizeResourceUrl } from '@docket/connections/resource-contract';
import type {
  AttachmentKind,
  AttachmentOut,
  ResourcePurpose,
} from '@docket/work/attachment-contract';
import { formatBytes } from '@docket/ui';
import { Calendar, FileText, Link as LinkIcon, Mail, MessageSquare } from '@docket/ui/icons';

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

/** The icon for each kind of attachment. */
export const ATTACHMENT_ICON: Readonly<Record<AttachmentKind, typeof LinkIcon>> = {
  email: Mail,
  athena_email: Mail,
  calendar_event: Calendar,
  file: FileText,
  url: LinkIcon,
  slack_thread: MessageSquare,
};

/** How one resource reads in a row. */
export interface ResourcePresentation {
  readonly label: string;
  /** What tells it apart from others of its kind, such as a file name or a sender. */
  readonly details: readonly string[];
  readonly Icon: typeof LinkIcon;
}

function metadataString(resource: AttachmentOut, field: string): string | null {
  const value = resource.metadata?.[field];
  return typeof value === 'string' ? value : null;
}

function present(...details: readonly (string | null)[]): readonly string[] {
  return details.filter((detail): detail is string => Boolean(detail));
}

function fileDetails(resource: AttachmentOut): readonly string[] {
  return present(
    resource.fileName === resource.title ? null : resource.fileName,
    resource.byteSize === null ? null : formatBytes(resource.byteSize),
  );
}

/** Copy and an icon for one attachment kind, without treating provider context as a plain link. */
export function attachmentPresentation(resource: AttachmentOut): ResourcePresentation {
  const Icon = ATTACHMENT_ICON[resource.kind];
  switch (resource.kind) {
    case 'email':
      return {
        label: 'Email',
        details: present(
          metadataString(resource, 'sender') ?? metadataString(resource, 'fromName'),
        ),
        Icon,
      };
    case 'athena_email':
      return {
        label: 'Email',
        details: present(
          metadataString(resource, 'fromName') ?? metadataString(resource, 'fromAddress'),
        ),
        Icon,
      };
    case 'calendar_event':
      return {
        label: 'Calendar',
        details: present(
          metadataString(resource, 'startsAt') ?? metadataString(resource, 'calendarTitle'),
        ),
        Icon,
      };
    case 'file':
      return { label: 'File', details: fileDetails(resource), Icon };
    case 'url':
      return { label: 'Link', details: [], Icon };
    case 'slack_thread': {
      const channel = metadataString(resource, 'channelName');
      return {
        label: 'Slack thread',
        details: present(
          channel ? `#${channel.replace(/^#/, '')}` : null,
          metadataString(resource, 'authorDisplayName'),
        ),
        Icon,
      };
    }
  }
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
