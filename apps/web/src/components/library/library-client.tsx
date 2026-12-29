'use client';

/** The workspace Library: full-corpus resource search and work-context browsing. */
import type { ExternalResourceType } from '@docket/connections/resource-provider-contract';
import type { SearchDocumentKind, SearchOut, SearchResult } from '../../lib/contracts/search';
import {
  type Column,
  EntityTable,
  type EntityTableGroup,
  EmptyState,
  useOwnPageScroll,
} from '@docket/ui/components';
import { Library, Link as LinkIcon, RefreshCw, type LucideIcon } from '@docket/ui/icons';
import { Separator, Skeleton } from '@docket/ui/primitives';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import {
  type JSX,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';

import { SEARCH_KIND_ICON } from '@/components/command-palette/use-hub-search';
import { PartialLoadBanner, QueryLoadFailure } from '@/components/feedback';
import { InPageSearchField } from '@/components/in-page-search/in-page-search-field';
import { InPageFindButton } from '@/components/in-page-search/in-page-find-button';
import { useInPageSearchTarget } from '@/components/in-page-search/in-page-search-provider';
import { RESOURCE_TYPE_ICON } from '@/components/mentions/mention-glyphs';
import { relativeTime } from '@/components/project-detail/format-time';
import { applyView, EMPTY_GROUP_ID } from '@/components/views/apply-view';
import { FilterToolbar } from '@/components/views/filter-toolbar';
import { PageHeader, PageHeading, PageTitle } from '@/components/views/page-layout';
import { type UseViewStateDefaults, useViewState } from '@/components/views/use-view-state';
import { api } from '@/lib/api';
import { useAppSearchParams } from '@/lib/app-location';
import {
  apiInfiniteQueryOptions,
  apiQueryOptions,
  queryKeys,
  useApiListQuery,
  useInfiniteApiListQuery,
} from '@/lib/query';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { buildLibrarySearchQuery, libraryQueryKeyPart, mergeLibraryPages } from './library-data';
import { LibraryAside, libraryListClass } from './library-aside';
import { fileFormatIcon } from './resource-icon';
import { useLibraryAside } from './use-library-aside';
import { resourcePageHref } from './resource-ref';
import { LibraryRowLink, refForRow } from './resource-row-link';
import {
  buildResourceCatalog,
  LIBRARY_KINDS,
  sourceLabel,
  sourceOf,
  libraryTypesOf,
  titleResolved,
} from './resource-catalog';

const SEARCH_DEBOUNCE_MS = 180;
const LIBRARY_VIEW_DEFAULTS: UseViewStateDefaults = { groupBy: { field: 'usedIn' } };
const resourceRowKey = (row: SearchResult): string => row.id;

/** Props for {@link LibraryClient}. */
export interface LibraryClientProps {
  /** The workspace whose resources are listed. */
  readonly orgId: string;
}

/** Pick the most specific glyph already used by resource mentions and search. */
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

/** Return the visible host name for an external URL. */
function hostOf(url: string | null): string | null {
  if (!url) return null;
  try {
    return new URL(url).host.replace(/^www\./, '');
  } catch {
    return null;
  }
}

/** Return an icon for a work-context group hint. */
function contextIcon(hint: string | undefined): LucideIcon | null {
  if (!hint || !(hint in SEARCH_KIND_ICON)) return null;
  return SEARCH_KIND_ICON[hint as SearchDocumentKind];
}

/** Props for {@link LibraryGlyph}. */
interface LibraryGlyphProps {
  readonly icon: LucideIcon;
}

/**
 * The quiet leading glyph shared by result names and group headers.
 *
 * @param props - The icon picked from the static resource and search-kind tables.
 * @returns the decorative icon.
 */
function LibraryGlyph({ icon: Icon }: LibraryGlyphProps): JSX.Element {
  return <Icon aria-hidden className="text-on-surface-variant size-4! shrink-0" />;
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
  const scrollPositions = useRef({ browse: 0, search: 0 });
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
    // Ignore the matching location update. The user may have typed more text while the router
    // applied this debounced value, and copying it back into the input would erase those keys.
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

  const columns: readonly Column<SearchResult>[] = useMemo(
    () => [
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
    ],
    [],
  );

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

  const endAdornment =
    resourcesQ.isFetchingNextPage ||
    (refillingSparsePage && resourcesQ.hasNextPage && !resourcesQ.isFetchNextPageError) ? (
      <div
        role="status"
        className="text-on-surface-variant text-body-medium flex min-h-12 items-center justify-center gap-2"
      >
        <RefreshCw aria-hidden className="size-4 animate-spin" />
        Loading more resources
      </div>
    ) : resourcesQ.isFetchNextPageError ? (
      <PartialLoadBanner
        density="compact"
        title="More resources could not load"
        onRetry={() => void resourcesQ.fetchNextPage()}
      >
        The resources above are still current.
      </PartialLoadBanner>
    ) : undefined;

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
        {resourcesQ.isPending ? (
          <div className="flex flex-col gap-1" aria-hidden="true">
            {Array.from({ length: 8 }, (_, index) => (
              <Skeleton key={index} className="h-10 w-full" />
            ))}
          </div>
        ) : initialError ? (
          <QueryLoadFailure title="Library" query={resourcesQ} />
        ) : applied.rows.length === 0 &&
          !refillingSparsePage &&
          !displayedSearchActive &&
          !filtered ? (
          <EmptyState icon={Library} title="Nothing referenced yet" />
        ) : (
          <div
            ref={gridRef}
            className={`${libraryListClass(openedId !== null, aside.expanded)} flex-1`}
          >
            <EntityTable
              columns={columns}
              {...(displayedSearchActive ? { rows: applied.rows } : { groups })}
              getRowKey={resourceRowKey}
              rowHref={(row) => {
                const ref = refForRow(orgId, row);
                return ref ? resourcePageHref(ref) : undefined;
              }}
              rowLinkColumnKey="name"
              renderRowLink={(linkProps) => <LibraryRowLink {...linkProps} onOpen={aside.open} />}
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
              onEndReached={loadNextPage}
              endAdornment={endAdornment}
              className={`h-full ${applied.rows.length === 0 && !refillingSparsePage ? 'invisible' : ''}`}
              aria-label={displayedSearchActive ? 'Library search results' : 'Library resources'}
            />
            {applied.rows.length === 0 && !refillingSparsePage ? (
              <div className="absolute inset-0 flex items-center justify-center">
                <EmptyState
                  icon={LinkIcon}
                  title="Nothing matches"
                  body="No document, link, or file matches this search and the active filters."
                  {...(filtered
                    ? {
                        cta: {
                          label: 'Clear filters',
                          onClick: () => {
                            setFilters([]);
                          },
                        },
                      }
                    : {})}
                />
              </div>
            ) : null}
          </div>
        )}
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
