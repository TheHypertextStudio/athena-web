'use client';

/** The workspace Library: full-corpus resource search and work-context browsing. */
import {
  EntityTable,
  type EntityTableGroup,
  EmptyState,
  useOwnPageScroll,
} from '@docket/ui/components';
import { Library, Link as LinkIcon, RefreshCw } from '@docket/ui/icons';
import { Separator, Skeleton } from '@docket/ui/primitives';
import {
  type JSX,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import {
  PartialLoadBanner,
  type QueryFailureSource,
  QueryLoadFailure,
} from '@/components/feedback';
import { InPageFindButton } from '@/components/in-page-search/in-page-find-button';
import { InPageSearchField } from '@/components/in-page-search/in-page-search-field';
import { useInPageSearchTarget } from '@/components/in-page-search/in-page-search-provider';
import { applyView, EMPTY_GROUP_ID } from '@/components/views/apply-view';
import { FilterToolbar } from '@/components/views/filter-toolbar';
import { PageHeader, PageHeading, PageTitle } from '@/components/views/page-layout';
import { type UseViewStateDefaults, useViewState } from '@/components/views/use-view-state';
import { api } from '@/lib/api';
import { useAppSearchParams } from '@/lib/app-location';
import type { SearchOut, SearchResult } from '@/lib/contracts/search';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import {
  apiInfiniteQueryOptions,
  apiQueryOptions,
  queryKeys,
  useApiListQuery,
  useInfiniteApiListQuery,
} from '@/lib/query';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { LibraryAside, libraryListClass } from './library-aside';
import { contextIcon, LIBRARY_COLUMNS, LibraryGlyph } from './library-columns';
import { buildLibrarySearchQuery, libraryQueryKeyPart, mergeLibraryPages } from './library-data';
import { buildResourceCatalog, LIBRARY_KINDS } from './resource-catalog';
import { resourcePageHref } from './resource-ref';
import { LibraryRowLink, refForRow } from './resource-row-link';
import { useLibraryAside } from './use-library-aside';

const SEARCH_DEBOUNCE_MS = 180;
const LIBRARY_VIEW_DEFAULTS: UseViewStateDefaults = { groupBy: { field: 'usedIn' } };
const resourceRowKey = (row: SearchResult): string => row.id;

/** Props for {@link LibraryClient}. */
export interface LibraryClientProps {
  /** The workspace whose resources are listed. */
  readonly orgId: string;
}

interface LibraryScrollState {
  browse: number;
  search: number;
}

interface LibraryContentProps {
  readonly orgId: string;
  readonly isPending: boolean;
  readonly initialError: boolean;
  readonly query: QueryFailureSource;
  readonly rows: readonly SearchResult[];
  readonly groups: readonly EntityTableGroup<SearchResult>[];
  readonly displayedSearchActive: boolean;
  readonly filtered: boolean;
  readonly refillingSparsePage: boolean;
  readonly opened: SearchResult | null;
  readonly openedId: string | null;
  readonly asideExpanded: boolean;
  readonly onOpenAside: (resourceId: string | null) => void;
  readonly onClearFilters: () => void;
  readonly onEndReached: () => void;
  readonly endAdornment: JSX.Element | undefined;
  readonly gridRef: RefObject<HTMLDivElement | null>;
  readonly tableRef: RefObject<HTMLElement | null>;
  readonly scrollPositions: RefObject<LibraryScrollState>;
}

interface LibraryEndAdornmentProps {
  readonly showSpinner: boolean;
  readonly showError: boolean;
  readonly onRetry: () => void;
}

/** Render the Library. */
export default function LibraryClient({ orgId }: LibraryClientProps): JSX.Element {
  useOwnPageScroll();
  const { state, setFilters, setGroupBy, setSort, setSearchParam, pushSearchParams } =
    useViewState(LIBRARY_VIEW_DEFAULTS);
  const router = useRouter();
  const searchParams = useAppSearchParams();
  const urlQuery = searchParams.get('q')?.trim() ?? '';
  const openedId = searchParams.get('resourceId');
  const [draft, setDraft] = useState(urlQuery);
  const [findOpen, setFindOpen] = useState(false);
  const query = useDebouncedValue(draft.trim(), SEARCH_DEBOUNCE_MS);
  const searchActive = query.length > 0;
  const gridRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const tableRef = useRef<HTMLElement | null>(null);
  const scrollPositions = useRef<LibraryScrollState>({ browse: 0, search: 0 });
  const restoredMode = useRef<'browse' | 'search' | null>(null);
  const pendingUrlQuery = useRef<string | null>(null);
  const { openSearch, restoreFocus } = useInPageSearchTarget({
    id: 'library',
    rootRef: gridRef,
    inputRef: searchInputRef,
    onOpen: () => {
      setFindOpen(true);
    },
  });

  useEffect(() => {
    if (urlQuery === pendingUrlQuery.current) {
      pendingUrlQuery.current = null;
      return;
    }
    setDraft(urlQuery);
  }, [urlQuery]);

  useEffect(() => {
    if (urlQuery === query) return;
    // Ignore the matching location update so keys typed while the router applies this debounced
    // value are not overwritten back into the input.
    pendingUrlQuery.current = query;
    setSearchParam('q', query || null);
  }, [query, setSearchParam, urlQuery]);

  const getQuery = useCallback(() => draft, [draft]);
  const aside = useLibraryAside({
    openedId,
    getQuery,
    gridRef,
    pushSearchParams,
    setSearchParam,
    router,
  });

  const resourcesDef = useMemo(
    () =>
      apiInfiniteQueryOptions<SearchOut>(
        queryKeys.search('org', libraryQueryKeyPart(query), orgId),
        (cursor, signal) =>
          api.v1.orgs[':orgId'].search.$get(
            {
              param: { orgId },
              query: buildLibrarySearchQuery(query, cursor),
            },
            { init: { signal } },
          ),
        (lastPage) => lastPage.nextCursor,
        query ? 'Could not search the library.' : 'Could not load the library.',
      ),
    [orgId, query],
  );
  const resourcesQ = useInfiniteApiListQuery(resourcesDef);
  const rows = useMemo(() => mergeLibraryPages(resourcesQ.data?.pages ?? []), [resourcesQ.data]);
  const catalog = useMemo(() => buildResourceCatalog(rows), [rows]);
  const resolvedSearchMode = useRef(searchActive);
  if (!resourcesQ.isPlaceholderData) resolvedSearchMode.current = searchActive;
  const displayedSearchActive = resourcesQ.isPlaceholderData
    ? resolvedSearchMode.current
    : searchActive;
  const presentationState = useMemo(
    () => (displayedSearchActive ? { filters: state.filters, groupBy: null, sort: [] } : state),
    [displayedSearchActive, state],
  );
  const applied = useMemo(
    () => applyView(rows, presentationState, catalog),
    [catalog, presentationState, rows],
  );

  const loadNextPage = useCallback(() => {
    if (
      !resourcesQ.isPlaceholderData &&
      resourcesQ.hasNextPage &&
      !resourcesQ.isFetchingNextPage &&
      !resourcesQ.isFetchNextPageError
    ) {
      void resourcesQ.fetchNextPage();
    }
  }, [resourcesQ]);

  const filtered = state.filters.length > 0;
  useEffect(() => {
    if (applied.rows.length === 0 && (rows.length === 0 || filtered)) loadNextPage();
  }, [applied.rows.length, filtered, loadNextPage, rows.length]);

  useLayoutEffect(() => {
    const table = tableRef.current;
    if (!table) return;
    if (aside.expanded) {
      restoredMode.current = null;
      return;
    }
    const mode = displayedSearchActive ? 'search' : 'browse';
    if (restoredMode.current === mode) return;
    restoredMode.current = mode;
    table.scrollTop = scrollPositions.current[mode];
  }, [applied.rows.length, aside.expanded, displayedSearchActive, resourcesQ.isPending]);

  const groups: readonly EntityTableGroup<SearchResult>[] = useMemo(
    () =>
      (applied.groups ?? []).map((group) => {
        const icon = group.id === EMPTY_GROUP_ID ? null : contextIcon(group.hint);
        return {
          id: group.id,
          label: group.label,
          rows: group.rows,
          ...(icon ? { decoration: <LibraryGlyph icon={icon} /> } : {}),
        };
      }),
    [applied.groups],
  );

  const onPage = openedId === null ? null : (rows.find((row) => row.entityId === openedId) ?? null);
  const deepLinkQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.search('org', `library:id:${openedId ?? ''}`, orgId),
      () =>
        api.v1.orgs[':orgId'].search.$get({
          param: { orgId },
          query: { kinds: LIBRARY_KINDS.join(','), ids: openedId ?? '', limit: '1' },
        }),
      'Could not load that entry.',
      { enabled: openedId !== null && onPage === null && !resourcesQ.isPending },
    ),
  );
  const opened = onPage ?? deepLinkQ.data?.items[0] ?? null;
  const initialError = resourcesQ.isError && rows.length === 0 && !resourcesQ.isFetchNextPageError;
  const refillingSparsePage =
    applied.rows.length === 0 &&
    (rows.length === 0 || filtered) &&
    (resourcesQ.hasNextPage || resourcesQ.isFetchingNextPage || resourcesQ.isFetchNextPageError);
  const endAdornment = renderLibraryEndAdornment({
    showSpinner:
      resourcesQ.isFetchingNextPage ||
      (refillingSparsePage && resourcesQ.hasNextPage && !resourcesQ.isFetchNextPageError),
    showError: resourcesQ.isFetchNextPageError,
    onRetry: () => {
      void resourcesQ.fetchNextPage();
    },
  });
  const listPaneVisibility =
    openedId !== null ? (aside.expanded ? 'hidden' : 'hidden @4xl:flex') : '';

  return (
    <div className="@container flex h-full min-h-0 w-full flex-1 overflow-hidden">
      <section
        className={`flex min-h-0 min-w-0 flex-1 flex-col gap-3 p-3 @2xl:gap-4 @2xl:p-4 ${listPaneVisibility}`}
      >
        <div className="flex shrink-0 flex-col gap-3 @2xl:gap-4">
          <PageHeader>
            <PageHeading>
              <PageTitle>Library</PageTitle>
            </PageHeading>
          </PageHeader>
          <div className="flex min-w-0 flex-col gap-3">
            {findOpen ? (
              <InPageSearchField
                inputRef={searchInputRef}
                value={draft}
                onValueChange={setDraft}
                onEscapeEmpty={() => {
                  setFindOpen(false);
                  restoreFocus();
                }}
                label="Search the Library"
                placeholder="Search Library"
                resultCount={applied.rows.length}
                pending={draft.trim() !== query || resourcesQ.isFetching}
              />
            ) : null}
            <FilterToolbar
              catalog={catalog}
              state={state}
              onFiltersChange={setFilters}
              onGroupByChange={setGroupBy}
              onSortChange={setSort}
              saveSlot={<InPageFindButton onClick={openSearch} />}
            />
          </div>
        </div>
        <LibraryContent
          orgId={orgId}
          isPending={resourcesQ.isPending}
          initialError={initialError}
          query={resourcesQ}
          rows={applied.rows}
          groups={groups}
          displayedSearchActive={displayedSearchActive}
          filtered={filtered}
          refillingSparsePage={refillingSparsePage}
          opened={opened}
          openedId={openedId}
          asideExpanded={aside.expanded}
          onOpenAside={aside.open}
          onClearFilters={() => {
            setFilters([]);
          }}
          onEndReached={loadNextPage}
          endAdornment={endAdornment}
          gridRef={gridRef}
          tableRef={tableRef}
          scrollPositions={scrollPositions}
        />
      </section>
      {openedId === null ? null : (
        <>
          <Separator
            orientation="vertical"
            className={aside.expanded ? 'hidden' : 'hidden @4xl:block'}
          />
          <LibraryAside
            orgId={orgId}
            row={opened}
            pending={deepLinkQ.isPending}
            expanded={aside.expanded}
            onToggleExpanded={aside.toggleExpanded}
            onClose={aside.close}
          />
        </>
      )}
    </div>
  );
}

function LibraryContent({
  orgId,
  isPending,
  initialError,
  query,
  rows,
  groups,
  displayedSearchActive,
  filtered,
  refillingSparsePage,
  opened,
  openedId,
  asideExpanded,
  onOpenAside,
  onClearFilters,
  onEndReached,
  endAdornment,
  gridRef,
  tableRef,
  scrollPositions,
}: LibraryContentProps): JSX.Element {
  if (isPending) {
    return (
      <div className="flex flex-col gap-1" aria-hidden="true">
        {Array.from({ length: 8 }, (_, index) => (
          <Skeleton key={index} className="h-10 w-full" />
        ))}
      </div>
    );
  }
  if (initialError) {
    return <QueryLoadFailure title="Library" query={query} />;
  }
  if (rows.length === 0 && !refillingSparsePage && !displayedSearchActive && !filtered) {
    return <EmptyState icon={Library} title="Nothing referenced yet" />;
  }
  const showEmptyOverlay = rows.length === 0 && !refillingSparsePage;
  return (
    <div ref={gridRef} className={`${libraryListClass(openedId !== null, asideExpanded)} flex-1`}>
      <EntityTable
        columns={LIBRARY_COLUMNS}
        {...(displayedSearchActive ? { rows } : { groups })}
        getRowKey={resourceRowKey}
        rowHref={(row) => {
          const ref = refForRow(orgId, row);
          return ref ? resourcePageHref(ref) : undefined;
        }}
        rowLinkColumnKey="name"
        renderRowLink={(linkProps) => <LibraryRowLink {...linkProps} onOpen={onOpenAside} />}
        containerInteraction={{
          ref: (element) => {
            tableRef.current = element;
          },
          onScroll: (event) => {
            const mode = displayedSearchActive ? 'search' : 'browse';
            scrollPositions.current[mode] = event.currentTarget.scrollTop;
          },
        }}
        {...(opened ? { selected: new Set([opened.id]) } : {})}
        virtualized
        onEndReached={onEndReached}
        endAdornment={endAdornment}
        className={`h-full ${showEmptyOverlay ? 'invisible' : ''}`}
        aria-label={displayedSearchActive ? 'Library search results' : 'Library resources'}
      />
      {showEmptyOverlay ? (
        <div className="absolute inset-0 flex items-center justify-center">
          <EmptyState
            icon={LinkIcon}
            title="Nothing matches"
            body="No document, link, or file matches this search and the active filters."
            {...(filtered ? { cta: { label: 'Clear filters', onClick: onClearFilters } } : {})}
          />
        </div>
      ) : null}
    </div>
  );
}

function renderLibraryEndAdornment({
  showSpinner,
  showError,
  onRetry,
}: LibraryEndAdornmentProps): JSX.Element | undefined {
  if (showSpinner) {
    return (
      <div
        role="status"
        className="text-on-surface-variant text-body-medium flex min-h-12 items-center justify-center gap-2"
      >
        <RefreshCw aria-hidden className="size-4 animate-spin" />
        Loading more resources
      </div>
    );
  }
  if (showError) {
    return (
      <PartialLoadBanner density="compact" title="More resources could not load" onRetry={onRetry}>
        The resources above are still current.
      </PartialLoadBanner>
    );
  }
  return undefined;
}
