'use client';

/** How a Library list row links to its item. */
import type { EntityTableRowLinkProps } from '@docket/ui/components';
import type { JSX } from 'react';

import Link from '@/components/docket-link';

import type { SearchResult } from '../../lib/contracts/search';
import { isPlainClick } from './resource-link';
import { type ResourceRef, resourceFromRoute } from './resource-ref';

/** The Library item a search row stands for. */
export function refForRow(orgId: string, row: SearchResult): ResourceRef | null {
  return resourceFromRoute(orgId, row.kind, row.entityId);
}

/** Props for {@link LibraryRowLink}. */
export interface LibraryRowLinkProps extends EntityTableRowLinkProps {
  /** Open the row's item beside the list. */
  readonly onOpen: (id: string) => void;
}

/** A plain click opens the item beside the list; a new tab gets its full page. */
export function LibraryRowLink({ onOpen, ...props }: LibraryRowLinkProps): JSX.Element {
  const { href, onClick, children, className, tabIndex, onMouseEnter, onFocus } = props;
  const id = decodeURIComponent(href.slice(href.lastIndexOf('/') + 1));
  return (
    <Link
      href={href}
      className={className}
      tabIndex={tabIndex}
      aria-current={props['aria-current']}
      onClick={(event) => {
        onClick(event);
        if (event.defaultPrevented || !isPlainClick(event)) return;
        event.preventDefault();
        onOpen(id);
      }}
      {...(onMouseEnter ? { onMouseEnter } : {})}
      {...(onFocus ? { onFocus } : {})}
    >
      {children}
    </Link>
  );
}
