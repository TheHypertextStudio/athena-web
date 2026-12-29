'use client';

/** Open, expand, collapse, and history-safe close state for the Library's side panel. */
import { type RefObject, useCallback, useEffect, useRef, useState } from 'react';

/** Router methods used when closing a Library panel. */
export interface LibraryAsideRouter {
  readonly back: () => void;
}

/** Inputs for {@link useLibraryAside}. */
export interface UseLibraryAsideOptions {
  /** The entity ID currently named in `?resourceId=`, or null when closed. */
  readonly openedId: string | null;
  /** Read the current search draft when pushing a newly opened item into history. */
  readonly getQuery: () => string;
  /** The list wrapper used to restore keyboard focus after closing the panel. */
  readonly gridRef: RefObject<HTMLDivElement | null>;
  /** Push a new history entry with both query and selected resource parameters. */
  readonly pushSearchParams: (updates: Readonly<Record<string, string | null>>) => void;
  /** Replace a single query parameter without leaving the current page. */
  readonly setSearchParam: (key: string, value: string | null) => void;
  /** Navigation router used to step back only when this page load opened the item. */
  readonly router: LibraryAsideRouter;
}

/** State and actions controlling the Library's right-hand panel. */
export interface LibraryAsideController {
  /** Whether the panel currently occupies the full Library content width. */
  readonly expanded: boolean;
  /** Open the given resource ID in the panel, or close when null. */
  readonly open: (resourceId: string | null) => void;
  /** Close the panel and return focus to the Library grid. */
  readonly close: () => void;
  /** Switch between split sidebar mode and full-width mode. */
  readonly toggleExpanded: () => void;
}

const OVERLAY_SELECTOR = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';

/** Return true when an interactive control owns the Escape key instead of the sidebar. */
function escapeOwnedByControl(target: EventTarget | null): boolean {
  if (document.querySelector(OVERLAY_SELECTOR)) return true;
  if (!(target instanceof HTMLElement)) return false;
  return (
    target instanceof HTMLInputElement ||
    target instanceof HTMLTextAreaElement ||
    target instanceof HTMLSelectElement ||
    target.isContentEditable
  );
}

/** Manage opening, expanding, collapsing, and Escape dismissal for the Library panel. */
export function useLibraryAside({
  openedId,
  getQuery,
  gridRef,
  pushSearchParams,
  setSearchParam,
  router,
}: UseLibraryAsideOptions): LibraryAsideController {
  const [expanded, setExpanded] = useState(false);
  const openedHereRef = useRef<string | null>(null);

  useEffect(() => {
    if (openedId === null) {
      setExpanded(false);
      openedHereRef.current = null;
    }
  }, [openedId]);

  const focusGrid = useCallback((): void => {
    requestAnimationFrame(() => {
      gridRef.current?.querySelector<HTMLElement>('[role="grid"]')?.focus();
    });
  }, [gridRef]);

  const close = useCallback((): void => {
    setExpanded(false);
    // Step back only when this page load pushed the item. Closing a shared link with router.back()
    // would leave Docket instead of returning to the Library list.
    if (openedId !== null && openedId === openedHereRef.current) {
      openedHereRef.current = null;
      router.back();
    } else {
      openedHereRef.current = null;
      setSearchParam('resourceId', null);
    }
    focusGrid();
  }, [focusGrid, openedId, router, setSearchParam]);

  const open = useCallback(
    (resourceId: string | null): void => {
      if (resourceId === null) {
        close();
        return;
      }
      if (openedId !== null) {
        if (openedHereRef.current !== null) openedHereRef.current = resourceId;
        setSearchParam('resourceId', resourceId);
        return;
      }
      openedHereRef.current = resourceId;
      pushSearchParams({ q: getQuery().trim() || null, resourceId });
    },
    [close, getQuery, openedId, pushSearchParams, setSearchParam],
  );

  const toggleExpanded = useCallback((): void => {
    setExpanded((current) => !current);
  }, []);

  useEffect(() => {
    if (openedId === null) return;
    const handleKeyDown = (event: KeyboardEvent): void => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      if (escapeOwnedByControl(event.target)) return;
      event.preventDefault();
      if (expanded) {
        setExpanded(false);
        return;
      }
      close();
    };
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [close, expanded, openedId]);

  return { expanded, open, close, toggleExpanded };
}
