'use client';

/** Static column definitions and leading icon helpers for the workspace Library table. */
import type { ExternalResourceType } from '@docket/connections/resource-provider-contract';
import type { Column } from '@docket/ui/components';
import type { LucideIcon } from '@docket/ui/icons';
import type { JSX } from 'react';

import { SEARCH_KIND_ICON } from '@/components/command-palette/use-hub-search';
import { RESOURCE_TYPE_ICON } from '@/components/mentions/mention-glyphs';
import { relativeTime } from '@/components/project-detail/format-time';
import type { SearchDocumentKind, SearchResult } from '@/lib/contracts/search';

import { libraryTypesOf, sourceLabel, sourceOf, titleResolved } from './resource-catalog';
import { fileFormatIcon } from './resource-icon';

/** Props for {@link LibraryGlyph}. */
export interface LibraryGlyphProps {
  readonly icon: LucideIcon;
}

/** Shared column definitions for the Library resource table. */
export const LIBRARY_COLUMNS: readonly Column<SearchResult>[] = [
  {
    key: 'name',
    header: 'Name',
    flex: true,
    priority: 'always',
    render: (row) => {
      const resolved = titleResolved(row);
      const host = resolved ? hostOf(row.externalUrl) : null;
      return (
        <span className="flex min-w-0 items-center gap-2">
          <LibraryGlyph icon={glyphFor(row)} />
          <span
            className={`min-w-0 truncate ${resolved ? 'text-label-large' : 'text-on-surface-variant'}`}
          >
            {row.title}
          </span>
          {host ? (
            <span className="text-on-surface-variant text-label-medium hidden shrink-0 @lg/table:inline">
              {host}
            </span>
          ) : null}
        </span>
      );
    },
  },
  {
    key: 'source',
    header: 'Source',
    width: '9rem',
    priority: 1,
    render: (row) => {
      const source = sourceOf(row);
      return (
        <span className="text-on-surface-variant text-label-medium truncate">
          {source ? sourceLabel(source) : 'Docket'}
        </span>
      );
    },
  },
  {
    key: 'updated',
    header: 'Updated',
    width: '6rem',
    align: 'end',
    priority: 2,
    render: (row) => (
      <span className="text-on-surface-variant text-label-medium">
        {relativeTime(row.updatedAt)}
      </span>
    ),
  },
];

/** The quiet leading glyph shared by result names and group headers. */
export function LibraryGlyph({ icon: Icon }: LibraryGlyphProps): JSX.Element {
  return <Icon aria-hidden className="text-on-surface-variant size-4! shrink-0" />;
}

/** Return an icon for a work-context group hint. */
export function contextIcon(hint: string | undefined): LucideIcon | null {
  if (!hint || !(hint in SEARCH_KIND_ICON)) return null;
  return SEARCH_KIND_ICON[hint as SearchDocumentKind];
}

function glyphFor(row: SearchResult): LucideIcon {
  const resourceType = row.facets['resourceType'];
  if (typeof resourceType === 'string' && resourceType in RESOURCE_TYPE_ICON) {
    return RESOURCE_TYPE_ICON[resourceType as ExternalResourceType];
  }
  if (libraryTypesOf(row).includes('document')) return RESOURCE_TYPE_ICON.document;
  if (row.facets['attachmentKind'] === 'file') {
    const mimeType = typeof row.facets['mimeType'] === 'string' ? row.facets['mimeType'] : null;
    return fileFormatIcon(mimeType, row.title);
  }
  return SEARCH_KIND_ICON[row.kind];
}

function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return null;
  }
}
