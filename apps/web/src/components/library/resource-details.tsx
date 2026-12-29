'use client';

/** Everything Docket knows about one Library item, for the side panel and the full page. */
import { RESOURCE_PROVIDER_LABEL } from '@docket/connections/resource-provider-contract';
import { formatBytes } from '@docket/ui';
import { Download, OpenInNew } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import {
  SEARCH_KIND_ICON,
  SEARCH_KIND_LABEL,
  searchKindNamed,
} from '@/components/command-palette/use-hub-search';
import Link from '@/components/docket-link';
import { RESOURCE_TYPE_LABEL } from '@/components/mentions/mention-glyphs';
import { relativeTime } from '@/components/project-detail/format-time';
import { workResourceFileHref } from '@/lib/use-work-resources';

import type { LibraryFileMetadata, LibraryItem } from './resource-item-data';
import { ResourcePreview } from './resource-preview';

/** The name to show for an item whose source has not reported a title yet. */
export function libraryItemTitle(item: LibraryItem): string {
  if (item.title) return item.title;
  if (!item.sourceUrl) return 'Untitled';
  return item.sourceUrl.replace(/^https?:\/\/(?:www\.)?/, '');
}

/** The file format as people name it: the extension, without the dot. */
function fileFormat(metadata: LibraryFileMetadata): string | null {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(metadata.fileName ?? '')?.[1];
  return extension ? `${extension.toUpperCase()} file` : null;
}

/** The short facts under an item's title, in reading order. */
function factsOf(item: LibraryItem): readonly string[] {
  const { metadata } = item;
  const facts =
    'canonicalUrl' in metadata
      ? [
          metadata.siteName ?? RESOURCE_PROVIDER_LABEL[metadata.provider],
          metadata.resourceType === 'unknown' ? null : RESOURCE_TYPE_LABEL[metadata.resourceType],
          metadata.ownerLabel,
        ]
      : [fileFormat(metadata), metadata.byteSize === null ? null : formatBytes(metadata.byteSize)];
  return [...facts, `Updated ${relativeTime(item.updatedAt)}`].filter(
    (fact): fact is string => fact !== null,
  );
}

const INLINE_PDF_SUBJECTS = ['task', 'project', 'program', 'initiative'] as const;

/** Where a PDF opens in the browser's own viewer, or null when it can only be downloaded. */
function pdfHref(item: LibraryItem, metadata: LibraryFileMetadata): string | null {
  if (metadata.mimeType?.toLowerCase() !== 'application/pdf') return null;
  if (metadata.subjectType === 'comment' || metadata.subjectType === 'update') {
    return `/v1/orgs/${encodeURIComponent(item.orgId)}/deliverables/${encodeURIComponent(item.id)}/preview`;
  }
  const subject = INLINE_PDF_SUBJECTS.find((kind) => kind === metadata.subjectType);
  if (!subject) return null;
  return workResourceFileHref(item.orgId, subject, metadata.subjectId, item.id, true);
}

/** One loaded item. */
interface ResourceItemProps {
  readonly item: LibraryItem;
}

interface OpenActionProps {
  readonly href: string;
}

/** Open the item where it lives: another Docket record here, anything else in a new tab. */
function OpenAction({ href }: OpenActionProps): JSX.Element {
  return (
    <Button asChild>
      {href.startsWith('/orgs/') ? (
        <Link href={href}>Open</Link>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer">
          <OpenInNew aria-hidden className="size-4" />
          Open
        </a>
      )}
    </Button>
  );
}

/** Open, or download, the item itself. */
function ItemActions({ item }: ResourceItemProps): JSX.Element | null {
  const file = 'canonicalUrl' in item.metadata ? null : item.metadata;
  const openHref = (file ? pdfHref(item, file) : null) ?? item.sourceUrl;
  if (!openHref && !file?.downloadUrl) return null;
  return (
    <div className="flex flex-wrap gap-2">
      {openHref ? <OpenAction href={openHref} /> : null}
      {file?.downloadUrl ? (
        <Button asChild variant={openHref ? 'secondary' : 'default'}>
          <a href={file.downloadUrl} download={file.fileName ?? true} data-native-navigation="">
            <Download aria-hidden className="size-4" />
            Download
          </a>
        </Button>
      ) : null}
    </div>
  );
}

/** One record that uses an item. */
interface ResourceUse {
  readonly kind: string;
  readonly id: string;
  readonly title: string;
  readonly href: string;
}

const CONTAINER_PATH: Readonly<Record<LibraryItem['usedIn'][number]['kind'], string>> = {
  initiative: 'initiatives',
  program: 'programs',
  project: 'projects',
  team: 'teams',
};

/** The records that use an item, then the larger work those records belong to. */
function usesOf(item: LibraryItem): readonly ResourceUse[] {
  const direct = item.usedBy.groups.flatMap((group) =>
    group.items.map((use) => ({
      kind: use.subjectType,
      id: use.subjectId,
      title: use.title,
      href: use.href,
    })),
  );
  const listed = new Set(direct.map((use) => `${use.kind}:${use.id}`));
  const containers = item.usedIn
    .filter((use) => !listed.has(`${use.kind}:${use.id}`))
    .map((use) => ({
      kind: use.kind,
      id: use.id,
      title: use.title,
      href: `/orgs/${item.orgId}/${CONTAINER_PATH[use.kind]}/${use.id}`,
    }));
  return [...direct, ...containers];
}

function UsedIn({ item }: ResourceItemProps): JSX.Element {
  const uses = usesOf(item);
  return (
    <section aria-label="Used in" className="flex flex-col gap-1">
      <h3 className="text-on-surface text-title-small">Used in</h3>
      {uses.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">Nothing uses this yet.</p>
      ) : (
        <ul className="-mx-2">
          {uses.map((use) => {
            const kind = searchKindNamed(use.kind, 'task');
            const Icon = SEARCH_KIND_ICON[kind];
            return (
              <li key={`${use.kind}:${use.id}`}>
                <Link
                  href={use.href}
                  className="hover:bg-surface-container-highest flex min-h-10 items-center gap-3 rounded-md px-2 py-1.5"
                >
                  <Icon aria-hidden className="text-on-surface-variant size-4! shrink-0" />
                  <span className="text-on-surface text-body-medium min-w-0 flex-1 wrap-anywhere">
                    {use.title}
                  </span>
                  <span className="text-on-surface-variant text-label-medium shrink-0">
                    {SEARCH_KIND_LABEL[kind]}
                  </span>
                </Link>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/** The facts, preview, actions and uses of one loaded item, without its title. */
export function ResourceDetails({ item }: ResourceItemProps): JSX.Element {
  return (
    <div className="flex min-w-0 flex-col gap-5">
      <p className="text-on-surface-variant text-body-medium flex flex-wrap gap-x-4 gap-y-1">
        {factsOf(item).map((fact) => (
          <span key={fact}>{fact}</span>
        ))}
      </p>
      <ItemActions item={item} />
      {item.description ? (
        <p className="text-on-surface text-body-medium max-w-[75ch] wrap-anywhere">
          {item.description}
        </p>
      ) : null}
      <ResourcePreview item={item} title={libraryItemTitle(item)} />
      <UsedIn item={item} />
    </div>
  );
}
