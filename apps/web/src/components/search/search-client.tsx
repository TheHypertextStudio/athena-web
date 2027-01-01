'use client';

/** Authenticated semantic search surface for hub-wide and org-scoped queries. */
import { EmptyState } from '@docket/ui/components';
import { Search } from '@docket/ui/icons';
import { Button, Input, Row, Skeleton, Stack } from '@docket/ui/primitives';
import { type JSX, useCallback, useEffect, useMemo, useState } from 'react';

import { useActiveOrg } from '@/components/active-org';
import {
  SEARCH_KIND_LABEL,
  searchResultSourceLabel,
} from '@/components/command-palette/use-hub-search';
import Link from '@/components/docket-link';
import { PartialLoadNotice } from '@/components/feedback';
import { OrgChip } from '@/components/org-chip';
import { useSearchPeopleOverlay } from '@/components/people/cached-person-search';
import { TaskTimerButton } from '@/components/time-tracking';
import { api } from '@/lib/api';
import { useAppPathname, useAppSearchParams } from '@/lib/app-location';
import type { SearchResult } from '@/lib/contracts/search';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { failureMessage } from '@/lib/failure-presentation';
import { apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';
import { hrefForSearchResult, isExternalSearchHref } from '@/lib/search-route';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { SearchFiltersSidebar } from './search-filters-sidebar';
import { SearchResultGlyph } from './search-result-glyph';
import {
  type SearchPageFilters,
  parseSearchPageFilters,
  searchPageFiltersToHttpQuery,
  searchPageHref,
} from './search-url-state';

const DEBOUNCE_MS = 180;
const PAGE_SIZE = 30;
const EMPTY_ORG_IDS: readonly string[] = [];

const EMPTY_FILTER_PATCH: Partial<SearchPageFilters> = {
  ids: [],
  families: [],
  kinds: [],
  sources: [],
  orgIds: [],
  ownerIds: [],
  assigneeIds: [],
  labelIds: [],
  statuses: [],
  healths: [],
  fromDate: '',
  toDate: '',
};

/** Props for {@link SearchClient}. */
export interface SearchClientProps {
  /** Whether the surface searches across all workspaces or a single org. */
  readonly scope: 'hub' | 'org';
  /** Active org id when {@link scope} is `'org'`. */
  readonly orgId?: string;
}

/** Props for {@link SearchResultRow}. */
export interface SearchResultRowProps {
  /** The result to render. */
  readonly result: SearchResult;
  /** Resolve an org id to its display name for the {@link OrgChip}. */
  readonly orgName: (orgId: string) => string;
}

interface SearchResultsPaneProps {
  readonly error: string | null;
  readonly loadingInitial: boolean;
  readonly loadingMore: boolean;
  readonly hasSearchRequest: boolean;
  readonly results: readonly SearchResult[];
  readonly nextCursor: string | null;
  readonly orgName: (orgId: string) => string;
  readonly onRetry: () => void;
  readonly onLoadMore: (cursor: string) => void;
}

/** Authenticated semantic search surface. */
export function SearchClient({ scope, orgId }: SearchClientProps): JSX.Element {
  const router = useRouter();
  const pathname = useAppPathname();
  const searchParams = useAppSearchParams();
  const searchParamString = searchParams.toString();
  const urlFilters = useMemo(
    () => parseSearchPageFilters(new URLSearchParams(searchParamString)),
    [searchParamString],
  );
  const { orgs, orgName } = useActiveOrg();

  const [draft, setDraft] = useState(urlFilters.query);
  const [filterState, setFilterState] = useState<SearchPageFilters>(urlFilters);
  const [cursor, setCursor] = useState<string | null>(null);
  const [accumulatedResults, setAccumulatedResults] = useState<readonly SearchResult[]>([]);

  useEffect(() => {
    setDraft(urlFilters.query);
    setFilterState(urlFilters);
    setCursor(null);
  }, [urlFilters]);

  const filters = useMemo<SearchPageFilters>(
    () => ({
      ...filterState,
      orgIds: scope === 'hub' ? filterState.orgIds : EMPTY_ORG_IDS,
    }),
    [filterState, scope],
  );

  const replaceFilters = useCallback(
    (next: SearchPageFilters) => {
      const href = searchPageHref(pathname, new URLSearchParams(searchParamString), next);
      const currentHref = searchParamString ? `${pathname}?${searchParamString}` : pathname;
      if (href !== currentHref) router.replace(href, { scroll: false });
    },
    [pathname, router, searchParamString],
  );

  const commitFilters = useCallback(
    (patch: Partial<SearchPageFilters>) => {
      const next: SearchPageFilters = {
        ...filters,
        query: draft.trim(),
        // A person who changes the search is no longer following a one-record deep link.
        ids: [],
        ...patch,
      };
      setDraft(next.query);
      setFilterState(next);
      setCursor(null);
      replaceFilters(next);
    },
    [draft, filters, replaceFilters],
  );

  // Settle the typed term with the shared primitive, then commit to the URL and query key rather
  // than triggering an isolated fetch via `useRemoteSearch`.
  const settledDraft = useDebouncedValue(draft.trim(), DEBOUNCE_MS);
  useEffect(() => {
    // Keep an initial `?id=` deep link intact, but clear it once someone starts a new search.
    const nextIds = settledDraft === filters.query ? filters.ids : [];
    const next: SearchPageFilters = { ...filters, query: settledDraft, ids: nextIds };
    if (settledDraft !== filters.query || nextIds !== filters.ids) {
      setFilterState(next);
      setCursor(null);
    }
    replaceFilters(next);
  }, [settledDraft, filters, replaceFilters]);

  const queryArgs = useMemo(
    () => searchPageFiltersToHttpQuery(filters, { limit: PAGE_SIZE, cursor }),
    [cursor, filters],
  );
  const queryKey = useMemo(() => JSON.stringify(queryArgs), [queryArgs]);
  const resultSetKey = useMemo(
    () => JSON.stringify({ scope, orgId: orgId ?? null, filters }),
    [filters, orgId, scope],
  );
  const hasSearchRequest = filters.query.length > 0 || filters.ids.length > 0;

  const searchQ = useApiQuery(
    apiQueryOptions(
      queryKeys.search(scope, queryKey, orgId),
      () =>
        scope === 'org' && orgId
          ? api.v1.orgs[':orgId'].search.$get({ param: { orgId }, query: queryArgs })
          : api.v1.hub.search.$get({ query: queryArgs }),
      'Search failed.',
      { enabled: hasSearchRequest && (scope === 'hub' || Boolean(orgId)) },
    ),
  );

  const data = searchQ.data ?? null;
  const loadingInitial = hasSearchRequest && searchQ.isPending && cursor === null;
  const loadingMore = hasSearchRequest && searchQ.isPending && cursor !== null;
  const error = searchQ.isError
    ? failureMessage(searchQ.error, 'Could not search your work.')
    : null;

  useEffect(() => {
    setAccumulatedResults([]);
  }, [resultSetKey]);

  useEffect(() => {
    if (!data) return;
    setAccumulatedResults((previous) => {
      if (!cursor) return data.items;
      const seen = new Set(previous.map((item) => item.id));
      return [...previous, ...data.items.filter((item) => !seen.has(item.id))];
    });
  }, [cursor, data]);

  const results = useSearchPeopleOverlay(scope, orgId, orgs, filters, accumulatedResults);

  return (
    <div className="mx-auto flex h-full w-full max-w-6xl flex-col gap-5 p-4 @2xl:p-6 @4xl:p-8">
      <header className="flex flex-col gap-3">
        <Row justify="between" align="center" className="gap-3">
          <div>
            <h1 className="text-on-surface text-title-large">Search</h1>
            <p className="text-on-surface-variant text-body-medium">
              {scope === 'org' && orgId ? 'Workspace scope' : 'All workspaces'}
            </p>
          </div>
          {hasActiveSearchFilters(filters) ? (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => {
                commitFilters(EMPTY_FILTER_PATCH);
              }}
            >
              Clear filters
            </Button>
          ) : null}
        </Row>
        <form
          role="search"
          onSubmit={(event) => {
            event.preventDefault();
            commitFilters({ query: draft.trim() });
          }}
        >
          <label className="sr-only" htmlFor="workspace-search-input">
            Search
          </label>
          <div className="border-outline-variant bg-surface-container-low flex items-center gap-2 rounded-lg border px-3 py-2">
            <Search aria-hidden="true" className="text-on-surface-variant size-5 shrink-0" />
            <Input
              id="workspace-search-input"
              value={draft}
              onChange={(event) => {
                setDraft(event.target.value);
              }}
              placeholder="Find work, people, updates, and activity"
              className="border-0 bg-transparent px-0 shadow-none focus-visible:ring-0"
            />
          </div>
        </form>
      </header>

      <div className="grid min-h-0 flex-1 gap-4 @4xl:grid-cols-[15rem_minmax(0,1fr)]">
        <SearchFiltersSidebar
          scope={scope}
          orgs={orgs}
          filters={filters}
          facets={data?.facets ?? []}
          onCommit={commitFilters}
        />
        <SearchResultsPane
          error={error}
          loadingInitial={loadingInitial}
          loadingMore={loadingMore}
          hasSearchRequest={hasSearchRequest}
          results={results}
          nextCursor={data?.nextCursor ?? null}
          orgName={orgName}
          onRetry={() => {
            void searchQ.refetch();
          }}
          onLoadMore={setCursor}
        />
      </div>
    </div>
  );
}

/**
 * One `/search` result row: the kind icon, title, org chip, snippet and matched-field pills,
 * linking to the result's canonical destination.
 *
 * @remarks
 * A `task` result additionally renders {@link TaskTimerButton} beside the link so tracking can
 * start without opening the task detail first. Exported so that affordance can be tested directly.
 */
export function SearchResultRow({ result, orgName }: SearchResultRowProps): JSX.Element {
  const href = hrefForSearchResult(result);
  const content = (
    <div className="border-outline-variant hover:bg-surface-container-low focus-visible:ring-ring flex min-w-0 gap-3 rounded-lg border px-3 py-3 transition-colors focus-visible:ring-2 focus-visible:outline-none">
      <SearchResultGlyph result={result} />
      <div className="min-w-0 flex-1">
        <Row gap={2} className="min-w-0 flex-wrap">
          <span className="text-body-large-emphasized truncate">{result.title}</span>
          <span className="text-on-surface-variant border-outline-variant text-body-medium shrink-0 rounded border px-1.5 py-0.5">
            {SEARCH_KIND_LABEL[result.kind]}
          </span>
          {result.organizationId ? (
            <OrgChip orgId={result.organizationId} name={orgName(result.organizationId)} />
          ) : null}
        </Row>
        {(result.snippet ?? result.summary) ? (
          <p className="text-on-surface-variant text-body-medium mt-1 line-clamp-2">
            {result.snippet ?? result.summary}
          </p>
        ) : null}
        <Row gap={2} className="mt-2 flex-wrap">
          {searchResultSourceLabel(result) ? (
            <span className="text-on-surface-variant text-body-medium">
              {searchResultSourceLabel(result)}
            </span>
          ) : null}
          {result.matchedFields.map((field) => (
            <span
              key={field}
              className="bg-surface-container text-on-surface-variant text-label-medium rounded px-1.5 py-0.5"
            >
              {field}
            </span>
          ))}
        </Row>
      </div>
    </div>
  );

  const linked = !href ? (
    content
  ) : isExternalSearchHref(href) ? (
    <a href={href} target="_blank" rel="noreferrer" className="block">
      {content}
    </a>
  ) : (
    <Link href={href} className="block">
      {content}
    </Link>
  );

  // `route.entityId` carries the real task id; `result.id` is a composite search-document id
  // that the timer API rejects.
  const taskId =
    result.kind === 'task' && result.route.type === 'entity' ? result.route.entityId : null;

  if (!taskId) return linked;

  return (
    <div className="flex min-w-0 items-start gap-2">
      <div className="min-w-0 flex-1">{linked}</div>
      <div className="shrink-0 pt-3">
        <TaskTimerButton taskId={taskId} title={result.title} controlSize="sm" withLabel={false} />
      </div>
    </div>
  );
}

function SearchResultsPane({
  error,
  loadingInitial,
  loadingMore,
  hasSearchRequest,
  results,
  nextCursor,
  orgName,
  onRetry,
  onLoadMore,
}: SearchResultsPaneProps): JSX.Element {
  if (error) {
    return (
      <main className="min-w-0">
        <PartialLoadNotice title="Search did not answer" onRetry={onRetry}>
          {error}
        </PartialLoadNotice>
      </main>
    );
  }
  if (loadingInitial) {
    // Only the initial search of a query shows skeletons; refetches keep current rows on screen.
    return (
      <main className="min-w-0">
        <Stack gap={1} aria-hidden="true">
          {Array.from({ length: 8 }, (_, index) => (
            <Skeleton key={index} className="h-20 rounded-lg" />
          ))}
        </Stack>
      </main>
    );
  }
  if (!hasSearchRequest) {
    return (
      <main className="min-w-0">
        <EmptyState icon={Search} title="Search" body="Results appear as you type." />
      </main>
    );
  }
  if (results.length === 0) {
    return (
      <main className="min-w-0">
        <EmptyState icon={Search} title="No results" body="Try another term or clear filters." />
      </main>
    );
  }
  return (
    <main className="min-w-0">
      <Stack gap={3}>
        <Stack as="ul" gap={1} className="min-w-0">
          {results.map((result) => (
            <li key={result.id}>
              <SearchResultRow result={result} orgName={orgName} />
            </li>
          ))}
        </Stack>
        {nextCursor ? (
          <Button
            variant="secondary"
            className="self-start"
            disabled={loadingMore}
            onClick={() => {
              onLoadMore(nextCursor);
            }}
          >
            {loadingMore ? 'Loading' : 'More'}
          </Button>
        ) : null}
      </Stack>
    </main>
  );
}

function hasActiveSearchFilters(filters: SearchPageFilters): boolean {
  return (
    filters.ids.length > 0 ||
    filters.families.length > 0 ||
    filters.kinds.length > 0 ||
    filters.sources.length > 0 ||
    filters.orgIds.length > 0 ||
    filters.ownerIds.length > 0 ||
    filters.assigneeIds.length > 0 ||
    filters.labelIds.length > 0 ||
    filters.statuses.length > 0 ||
    filters.healths.length > 0 ||
    Boolean(filters.fromDate || filters.toDate)
  );
}
