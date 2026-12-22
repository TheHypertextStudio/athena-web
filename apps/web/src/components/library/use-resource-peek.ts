'use client';

/** Opening and closing the side panel for a Library item. */
import { useCallback, useMemo } from 'react';

import { useAppSearchParams } from '@/lib/app-location';
import { useAppRouter } from '@/lib/interactions/navigation';

import {
  formatResourceParam,
  parseResourceParam,
  RESOURCE_PARAM,
  type ResourceRef,
} from './resource-ref';

/**
 * The item this page load opened from a link, as a parameter value.
 *
 * @remarks
 * Closing goes back one history entry when this app put the panel there. A panel someone arrived at
 * through a shared address has no entry of ours behind it, and going back would leave Docket.
 */
let openedHere: string | null = null;

/** The current address with the side panel showing `value`, or with no panel for null. */
function hrefWithResource(value: string | null): string {
  const url = new URL(window.location.href);
  if (value === null) url.searchParams.delete(RESOURCE_PARAM);
  else url.searchParams.set(RESOURCE_PARAM, value);
  return `${url.pathname}${url.search}${url.hash}`;
}

/** Open an item in the side panel over the current page. */
export function useOpenResource(): (ref: ResourceRef) => void {
  const router = useAppRouter();
  return useCallback(
    (ref) => {
      openedHere = formatResourceParam(ref);
      router.push(hrefWithResource(openedHere), { scroll: false });
    },
    [router],
  );
}

/** What the side panel shows, and how to close it. */
export interface ResourcePeekState {
  readonly item: ResourceRef | null;
  readonly close: () => void;
}

/** Read the open item from the address. */
export function useResourcePeek(): ResourcePeekState {
  const router = useAppRouter();
  const value = useAppSearchParams().get(RESOURCE_PARAM);
  const item = useMemo(() => parseResourceParam(value), [value]);
  const close = useCallback(() => {
    if (value !== null && value === openedHere) {
      openedHere = null;
      router.back();
      return;
    }
    router.replace(hrefWithResource(null), { scroll: false });
  }, [router, value]);
  return { item, close };
}
