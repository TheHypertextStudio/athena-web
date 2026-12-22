'use client';

/** The item open beside the Library's list. On a phone it takes the list's place. */
import { Button, Skeleton } from '@docket/ui/primitives';
import type { JSX } from 'react';

import type { SearchResult } from '../../lib/contracts/search';

import { ResourcePanel } from './resource-panel';
import { refForRow } from './resource-row-link';

const ASIDE_CLASS =
  'bg-surface-container-low flex min-h-0 min-w-0 flex-col overflow-hidden rounded-xl';

/** Props for {@link LibraryAside}. */
export interface LibraryAsideProps {
  readonly orgId: string;
  /** The open item's row, or null while it loads or when it cannot be found. */
  readonly row: SearchResult | null;
  readonly pending: boolean;
  readonly onClose: () => void;
}

/** Show the open item, its loading state, or that it is gone. */
export function LibraryAside({ orgId, row, pending, onClose }: LibraryAsideProps): JSX.Element {
  const ref = row ? refForRow(orgId, row) : null;
  if (row && ref)
    return (
      <aside aria-label={`Details for ${row.title}`} className={ASIDE_CLASS}>
        <ResourcePanel key={ref.id} resource={ref} title={row.title} onClose={onClose} />
      </aside>
    );
  // placeholder: the item named in the address, which is not on the loaded page.
  if (pending)
    return (
      <aside aria-label="Loading item" aria-busy="true" className={`${ASIDE_CLASS} gap-3 p-4`}>
        <Skeleton className="h-7 w-2/3" />
        <Skeleton className="h-40 w-full" />
      </aside>
    );
  return (
    <aside aria-label="Item not found" className={`${ASIDE_CLASS} gap-2 p-4`}>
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
