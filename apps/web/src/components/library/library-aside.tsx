'use client';

/** The item open beside the Library's list. On a phone it takes the list's place. */
import { Button, Skeleton } from '@docket/ui/primitives';
import type { JSX } from 'react';

import type { SearchResult } from '../../lib/contracts/search';

import { ResourcePanel } from './resource-panel';
import { refForRow } from './resource-row-link';

const ASIDE_BASE_CLASS = 'flex min-h-0 min-w-0 flex-col overflow-hidden';

/** Props for {@link LibraryAside}. */
export interface LibraryAsideProps {
  readonly orgId: string;
  /** The open item's row, or null while it loads or when it cannot be found. */
  readonly row: SearchResult | null;
  readonly pending: boolean;
  /** Whether the panel currently fills the Library content width. */
  readonly expanded?: boolean | undefined;
  /** Toggle between split sidebar mode and full-width mode. */
  readonly onToggleExpanded?: (() => void) | undefined;
  readonly onClose: () => void;
}

/** Return the grid class for the Library list/panel split layout. */
export function libraryGridClass(hasOpenItem: boolean, expanded: boolean): string {
  if (!hasOpenItem || expanded) return 'grid min-h-0 min-w-0 flex-1 gap-6';
  return 'grid min-h-0 min-w-0 flex-1 gap-6 @4xl:grid-cols-[minmax(0,1fr)_24rem] @6xl:grid-cols-[minmax(0,1fr)_28rem]';
}

/** Return the visibility class for the Library list wrapper while a panel is open. */
export function libraryListClass(hasOpenItem: boolean, expanded: boolean): string {
  if (!hasOpenItem) return 'relative min-h-0 min-w-0';
  if (expanded) return 'hidden relative min-h-0 min-w-0';
  return 'hidden @4xl:block relative min-h-0 min-w-0';
}

/** Show the open item, its loading state, or that it is gone. */
export function LibraryAside({
  orgId,
  row,
  pending,
  expanded = false,
  onToggleExpanded,
  onClose,
}: LibraryAsideProps): JSX.Element {
  const ref = row ? refForRow(orgId, row) : null;
  const className = asideClass(expanded);
  if (row && ref)
    return (
      <aside aria-label={`Details for ${row.title}`} className={className}>
        <ResourcePanel
          key={ref.id}
          resource={ref}
          title={row.title}
          expanded={expanded}
          onToggleExpanded={onToggleExpanded}
          expandClassName="hidden @4xl:inline-flex"
          backLabel="Back to Library"
          backClassName={expanded ? undefined : '@4xl:hidden'}
          closeClassName={expanded ? 'hidden' : 'hidden @4xl:inline-flex'}
          onClose={onClose}
        />
      </aside>
    );
  // placeholder: the item named in the address, which is not on the loaded page.
  if (pending)
    return (
      <aside aria-label="Loading item" aria-busy="true" className={`${className} gap-3 p-4`}>
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-40 w-full" />
      </aside>
    );
  return (
    <aside aria-label="Item not found" className={`${className} gap-2 p-4`}>
      <h2 className="text-on-surface text-title-small">Item not found</h2>
      <p className="text-on-surface-variant text-body-medium">
        It was removed, or you do not have access to it.
      </p>
      <Button variant="secondary" className="self-start" onClick={onClose}>
        Close
      </Button>
    </aside>
  );
}

function asideClass(expanded: boolean): string {
  return expanded
    ? `${ASIDE_BASE_CLASS} flex-1`
    : `${ASIDE_BASE_CLASS} flex-1 @4xl:w-[26rem] @4xl:flex-none @6xl:w-[30rem]`;
}
