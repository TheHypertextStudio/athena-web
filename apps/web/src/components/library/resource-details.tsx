'use client';

/** Everything Docket knows about one Library item, for the side panel and the full page. */
import { RESOURCE_PROVIDER_LABEL } from '@docket/connections/resource-provider-contract';
import { formatBytes } from '@docket/ui';
import { Download, OpenInNew } from '@docket/ui/icons';
import {
  Button,
  Popover,
  PopoverBody,
  PopoverContent,
  PopoverTrigger,
} from '@docket/ui/primitives';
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

/** The file format as people name it: the uppercase extension, without the dot. */
function fileFormat(metadata: LibraryFileMetadata): string | null {
  const extension = /\.([a-z0-9]{1,8})$/i.exec(metadata.fileName ?? '')?.[1];
  return extension ? extension.toUpperCase() : null;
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

/** Props for {@link ResourceDetails}. */
export interface ResourceDetailsProps {
  readonly item: LibraryItem;
  /** Keep actions in the body strip (side panel) or let the full page place them in its header. */
  readonly actionsPlacement?: 'inline' | 'external' | undefined;
  /** Hide the facts line when the host header already displays it. */
  readonly hideFacts?: boolean | undefined;
}

interface OpenActionProps {
  readonly href: string;
  readonly primary: boolean;
  readonly compact: boolean;
}

/** Open the item where it lives: another Docket record here, anything else in a new tab. */
function OpenAction({ href, primary, compact }: OpenActionProps): JSX.Element {
  const variant = compact ? 'ghost' : primary ? 'secondary' : 'ghost';
  const label = compact ? <span className="hidden @2xl:inline">Open</span> : 'Open';
  return (
    <Button asChild variant={variant} size="sm">
      {href.startsWith('/orgs/') ? (
        <Link href={href} aria-label="Open">
          {compact ? <OpenInNew aria-hidden className="size-4" /> : null}
          {label}
        </Link>
      ) : (
        <a href={href} target="_blank" rel="noopener noreferrer" aria-label="Open">
          <OpenInNew aria-hidden className="size-4" />
          {label}
        </a>
      )}
    </Button>
  );
}

/** Short facts under an item's title, joined with interpuncts on one quiet line. */
export function ResourceFacts({ item }: ResourceItemProps): JSX.Element {
  return <p className="text-on-surface-variant text-body-small">{factsOf(item).join(' · ')}</p>;
}

/** Props for {@link ResourceActions}. */
export interface ResourceActionsProps {
  readonly item: LibraryItem;
  /** Icon-first ghost actions for the unified surface header bar. */
  readonly compact?: boolean | undefined;
}

interface DownloadActionProps {
  readonly href: string;
  readonly fileName: string | null | undefined;
  readonly hasOpen: boolean;
  readonly compact: boolean;
}

function DownloadAction({ href, fileName, hasOpen, compact }: DownloadActionProps): JSX.Element {
  const variant = compact || hasOpen ? 'ghost' : 'secondary';
  return (
    <Button asChild variant={variant} size="sm">
      <a href={href} download={fileName ?? true} data-native-navigation="" aria-label="Download">
        <Download aria-hidden className="size-4" />
        {compact ? <span className="hidden @2xl:inline">Download</span> : 'Download'}
      </a>
    </Button>
  );
}

function resourceActionTargets(item: LibraryItem): {
  readonly openHref: string | null;
  readonly downloadUrl: string | null;
  readonly fileName: string | null | undefined;
} {
  const file = 'canonicalUrl' in item.metadata ? null : item.metadata;
  return {
    openHref: (file ? pdfHref(item, file) : null) ?? item.sourceUrl,
    downloadUrl: file?.downloadUrl ?? null,
    fileName: file?.fileName,
  };
}

/** Open, or download, the item itself with calm, compact actions. */
export function ResourceActions({
  item,
  compact = false,
}: ResourceActionsProps): JSX.Element | null {
  const { openHref, downloadUrl, fileName } = resourceActionTargets(item);
  if (!openHref && !downloadUrl) return null;
  return (
    <div className={compact ? 'flex items-center gap-0.5' : 'flex flex-wrap items-center gap-1.5'}>
      {openHref ? <OpenAction href={openHref} primary compact={compact} /> : null}
      {downloadUrl ? (
        <DownloadAction
          href={downloadUrl}
          fileName={fileName}
          hasOpen={Boolean(openHref)}
          compact={compact}
        />
      ) : null}
    </div>
  );
}

/** Compact single-line `Used in` link (plus overflow popover) for the bottom status bar. */
export function ResourceUsedInInline({ item }: ResourceItemProps): JSX.Element | null {
  const uses = usesOf(item);
  const first = uses[0];
  if (!first) return null;
  const firstKind = searchKindNamed(first.kind, 'task');
  const FirstIcon = SEARCH_KIND_ICON[firstKind];
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <Link
        href={first.href}
        className="hover:text-on-surface text-on-surface-variant inline-flex min-h-6 min-w-0 items-center gap-1.5 pointer-coarse:min-h-10"
      >
        <FirstIcon aria-hidden className="size-3.5 shrink-0" />
        <span className="truncate">{first.title}</span>
      </Link>
      {uses.length > 1 ? (
        <Popover>
          <PopoverTrigger asChild>
            <Button type="button" variant="ghost" size="sm" className="shrink-0 font-mono">
              +{uses.length - 1}
            </Button>
          </PopoverTrigger>
          <PopoverContent align="end" width="md">
            <PopoverBody>
              <ul className="flex flex-col gap-0.5">
                {uses.map((use) => {
                  const kind = searchKindNamed(use.kind, 'task');
                  const Icon = SEARCH_KIND_ICON[kind];
                  return (
                    <li key={`${use.kind}:${use.id}`}>
                      <Link
                        href={use.href}
                        className="hover:bg-surface-container-highest flex min-h-9 items-center gap-2 rounded-md px-2 py-1"
                      >
                        <Icon aria-hidden className="text-on-surface-variant size-4 shrink-0" />
                        <span className="text-on-surface text-body-small min-w-0 flex-1 truncate">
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
            </PopoverBody>
          </PopoverContent>
        </Popover>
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
    <section aria-label="Used in" className="flex flex-col gap-0.5">
      <h3 className="text-on-surface-variant text-label-large">Used in</h3>
      {uses.length === 0 ? (
        <p className="text-on-surface-variant text-body-small">Nothing uses this yet.</p>
      ) : (
        <ul className="-mx-2">
          {uses.map((use) => {
            const kind = searchKindNamed(use.kind, 'task');
            const Icon = SEARCH_KIND_ICON[kind];
            return (
              <li key={`${use.kind}:${use.id}`}>
                <Link
                  href={use.href}
                  className="hover:bg-surface-container-highest flex min-h-9 items-center gap-2.5 rounded-md px-2 py-1"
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
export function ResourceDetails({
  item,
  actionsPlacement = 'inline',
  hideFacts = false,
}: ResourceDetailsProps): JSX.Element {
  const showStrip = !hideFacts || actionsPlacement === 'inline';
  return (
    <div className="flex min-w-0 flex-col gap-3">
      {showStrip ? (
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5">
          {hideFacts ? null : <ResourceFacts item={item} />}
          {actionsPlacement === 'inline' ? <ResourceActions item={item} /> : null}
        </div>
      ) : null}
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
