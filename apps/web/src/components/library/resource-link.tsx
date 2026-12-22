'use client';

/** The link every reference to a Library item uses. */
import type { ComponentProps, JSX, MouseEvent } from 'react';

import Link from '@/components/docket-link';

import { resourcePageHref, type ResourceRef } from './resource-ref';
import { useOpenResource } from './use-resource-peek';

/** Whether a click asks this tab to open the link, rather than a new tab, window or download. */
export function isPlainClick(event: MouseEvent<HTMLAnchorElement>): boolean {
  return event.button === 0 && !event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey;
}

/** Props for {@link ResourceLink}. */
export interface ResourceLinkProps extends Omit<ComponentProps<typeof Link>, 'href' | 'resource'> {
  /** The item to open. */
  readonly item: ResourceRef;
}

/**
 * A link to a Library item. A plain click opens the side panel; opening it in a new tab, or copying
 * its address, gives the item's full page.
 */
export function ResourceLink({ item, onClick, ...props }: ResourceLinkProps): JSX.Element {
  const open = useOpenResource();
  return (
    <Link
      {...props}
      href={resourcePageHref(item)}
      onClick={(event) => {
        onClick?.(event);
        if (event.defaultPrevented || !isPlainClick(event)) return;
        event.preventDefault();
        open(item);
      }}
    />
  );
}
