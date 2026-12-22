'use client';

import {
  PROVIDER_CATALOG,
  type ConnectorProviderId,
} from '@docket/connections/provider-catalog-contract';

import {
  defaultEntityDisplay,
  type EntityDisplaySubjectType,
} from '@docket/work/entity-display-contract';
import { type MentionEntityKind } from '../../lib/contracts/mention';
import {
  type SearchDocumentKind,
  type SearchOut,
  type SearchResult,
} from '../../lib/contracts/search';
import {
  Activity,
  Building,
  Calendar,
  CheckCircle2,
  FileText,
  FolderKanban,
  GanttChart,
  Layers,
  Link,
  ListView,
  MessageSquare,
  Workflow,
  Tag,
  Target,
  type LucideIcon,
  User,
  Users,
} from '@docket/ui/icons';
import { useAppRouter as useRouter } from '@/lib/interactions/navigation';
import { createElement, useCallback, useMemo } from 'react';

import { ActorAvatar } from '@docket/ui/components';
import { useCachedPersonSearch, mergeCachedPeople } from '@/components/people/cached-person-search';
import { useActiveOrg } from '@/components/active-org';
import { EntityIconGlyph } from '@/components/entity-display/entity-icon-glyph';
import { api } from '@/lib/api';
import { queryKeys } from '@/lib/query';
import { hrefForSearchResult, isExternalSearchHref } from '@/lib/search-route';
import { useRemoteSearch } from '@/lib/use-remote-search';

import type { PaletteItem, PaletteScope } from './types';

/** How long to wait after the last keystroke before issuing a search (ms). */
const DEBOUNCE_MS = 180;

/** The glyph for each search-hit entity kind. */
export const SEARCH_KIND_ICON: Record<SearchDocumentKind, LucideIcon> = {
  organization: Building,
  team: Users,
  member: User,
  agent: Workflow,
  agent_session: Activity,
  task: CheckCircle2,
  project: FolderKanban,
  program: Layers,
  initiative: Target,
  milestone: GanttChart,
  cycle: Calendar,
  label: Tag,
  saved_view: ListView,
  comment: MessageSquare,
  update: Activity,
  attachment: Link,
  calendar_event: Calendar,
  activity: Activity,
  // A generic glyph only when nothing better is known: a Library row prefers the per-provider
  // glyph in `mention-glyphs.ts`, keyed off the resource's `provider` facet.
  external_resource: FileText,
};

/** Human labels for semantic search kinds. */
export const SEARCH_KIND_LABEL: Record<SearchDocumentKind, string> = {
  organization: 'Workspace',
  team: 'Team',
  member: 'Person',
  agent: 'Agent',
  agent_session: 'Agent session',
  task: 'Task',
  project: 'Project',
  program: 'Program',
  initiative: 'Initiative',
  milestone: 'Milestone',
  cycle: 'Cycle',
  label: 'Label',
  saved_view: 'Saved view',
  comment: 'Comment',
  update: 'Update',
  attachment: 'Attachment',
  calendar_event: 'Calendar event',
  activity: 'Activity',
  external_resource: 'Resource',
};

/**
 * Normalize a mention's entity kind into the key {@link SEARCH_KIND_ICON}/{@link SEARCH_KIND_LABEL}
 * are indexed by.
 *
 * @remarks
 * `MentionEntityKind` and `SearchDocumentKind` agree on every name except one: a mentionable
 * person is `'actor'` in the mention grammar (the row a Docket entity mention points at) but
 * `'member'` in the search-kind vocabulary (the row a search hit belongs to). Every call site that
 * looks up a mentioned entity's glyph or label needs this same one-name translation — centralizing
 * it here means a future third name for "person" only needs to change in one place.
 */
export function searchKindFor(entityKind: MentionEntityKind): SearchDocumentKind {
  return entityKind === 'actor' ? 'member' : entityKind;
}

/**
 * The search kind for a kind named by another contract, or `fallback` when search has no such kind.
 */
export function searchKindNamed(kind: string, fallback: SearchDocumentKind): SearchDocumentKind {
  if (kind === 'actor') return 'member';
  return isSearchKind(kind) ? kind : fallback;
}

function isSearchKind(kind: string): kind is SearchDocumentKind {
  return Object.hasOwn(SEARCH_KIND_LABEL, kind);
}

interface SearchResultToPaletteItemInput {
  close: () => void;
  orgName: (orgId: string) => string;
  navigate: (href: string) => void;
  navigateExternal?: (href: string) => void;
}

/** Normalize one semantic search result into a command-palette row. */
export function searchResultToPaletteItem(
  hit: SearchResult,
  input: SearchResultToPaletteItemInput,
): PaletteItem {
  const href = hrefForSearchResult(hit);
  const navigateExternal =
    input.navigateExternal ??
    ((target) => {
      window.location.assign(target);
    });
  return {
    id: `hit:${hit.id}`,
    section: 'results',
    label: hit.title,
    hint: resultHint(hit),
    icon: searchResultIcon(hit),
    searchScore: hit.score,
    org: hit.organizationId
      ? { id: hit.organizationId, name: input.orgName(hit.organizationId) }
      : undefined,
    source: searchResultSourceLabel(hit),
    run: () => {
      input.close();
      if (!href) return;
      if (isExternalSearchHref(href)) navigateExternal(href);
      else input.navigate(href);
    },
  };
}

/** Return the custom entity identity when this search kind has one. */
function searchResultIcon(hit: SearchResult) {
  if (hit.kind === 'member')
    return createElement(ActorAvatar, { kind: 'human', name: hit.title, size: 20 });
  const subjectType = searchDisplaySubjectType(hit.kind);
  if (!subjectType || !hit.organizationId) return SEARCH_KIND_ICON[hit.kind];
  const display = hit.display ?? defaultEntityDisplay(subjectType, hit.entityId);
  return createElement(EntityIconGlyph, {
    subjectType,
    glyph: display.glyph,
    colorKey: display.colorKey,
    customColor: display.customColor,
    size: 20,
  });
}

/** Map native search kinds to their presentation records. */
function searchDisplaySubjectType(kind: SearchDocumentKind): EntityDisplaySubjectType | null {
  switch (kind) {
    case 'team':
    case 'task':
    case 'project':
    case 'program':
    case 'initiative':
    case 'milestone':
    case 'cycle':
    case 'label':
      return kind;
    default:
      return null;
  }
}

function resultHint(hit: SearchResult): string | undefined {
  const context = hit.subject?.title
    ? `${SEARCH_KIND_LABEL[hit.subject.kind]}: ${hit.subject.title}`
    : (hit.summary ?? hit.snippet);
  return context ? `${SEARCH_KIND_LABEL[hit.kind]} · ${context}` : SEARCH_KIND_LABEL[hit.kind];
}

/** Label imported work by its provider even when that provider is not an event source. */
export function searchResultSourceLabel(hit: SearchResult): string | undefined {
  const provider = hit.facets['provider'];
  if (typeof provider === 'string' && Object.hasOwn(PROVIDER_CATALOG, provider)) {
    return PROVIDER_CATALOG[provider as ConnectorProviderId].name;
  }
  return hit.source ? searchSourceLabel(hit.source.system) : undefined;
}

/** Format a source-system name consistently in search results and filters. */
export function searchSourceLabel(source: string): string {
  if (source === 'github') return 'GitHub';
  return source
    .split('_')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/** The reactive state of a cross-org search request. */
export interface HubSearchState {
  /** The org-chipped search-result commands for the current query. */
  results: readonly PaletteItem[];
  /** Whether a search request is in flight (drives the result-pane skeleton). */
  loading: boolean;
  /** A human-readable search error to surface (role=alert), or `null`. */
  error: string | null;
  /** Whether the query is non-empty (i.e. results should be shown at all). */
  hasQuery: boolean;
}

/** Inputs for {@link useHubSearch}. */
interface HubSearchInput {
  /** The raw query string. */
  query: string;
  /** The active scope; `org` narrows results to the bound org client-side. */
  scope: PaletteScope;
  /** Close the palette; result selection calls this before navigating. */
  close: () => void;
  /**
   * Whether the palette is on screen.
   *
   * @remarks
   * The palette is mounted by the app shell on every page and only returns null *after* its hooks
   * run, so without this the empty-query browse fires on every page load and again on every window
   * refocus. Recents are worth fetching when someone opens the palette, not when they open the app.
   */
  open: boolean;
}

/**
 * Debounced cross-org entity search for the command palette.
 *
 * @remarks
 * Reads `api.v1.hub.search` — which fans out across every org the caller belongs to and
 * returns org-chipped semantic hits — and normalizes each hit into a
 * selectable {@link PaletteItem} whose `run` deep-links into the originating org. The query
 * string is debounced before it enters the {@link queryKeys.search} key, so the dynamic-data layer
 * handles the request lifecycle: it is keyed (so a repeated query is served from cache), deduped,
 * and inherently race-safe (a superseded query's result lands under its own key and is never
 * shown). The request is deliberately **not** gated on a non-empty term — an empty box browses
 * recents, which is the palette's most common opening move. In the `org` scope the request goes
 * through the org route instead of filtering Hub results client-side.
 *
 * @param input - The query, scope, and the palette `close` callback.
 * @returns the reactive {@link HubSearchState}.
 */
export function useHubSearch({ query, scope, close, open }: HubSearchInput): HubSearchState {
  const router = useRouter();
  const { activeOrgId, orgName, orgs } = useActiveOrg();

  const trimmed = query.trim();
  const hasQuery = trimmed.length > 0;
  const orgFilter = scope === 'org' ? activeOrgId : null;
  const rankingOrgId = activeOrgId ?? null;

  const searchQ = useRemoteSearch<SearchOut>({
    query,
    debounceMs: DEBOUNCE_MS,
    // No `minChars`: an empty term is a real request here, not an absence of one.
    enabled: open && (scope === 'hub' || Boolean(orgFilter)),
    key: (term) => queryKeys.search(scope, term, scope === 'hub' ? rankingOrgId : orgFilter),
    fetch: (term) =>
      orgFilter
        ? api.v1.orgs[':orgId'].search.$get({
            param: { orgId: orgFilter },
            // Omitting `q` asks the same endpoint to browse: recently-touched rows instead of
            // matches. An open palette with an empty box is a jumping-off point, and offering
            // nothing there wastes the most common keystroke in the app.
            query: {
              ...(term.length > 0 ? { q: term } : {}),
              limit: '20',
              surface: 'palette',
            },
          })
        : api.v1.hub.search.$get({
            query: {
              ...(term.length > 0 ? { q: term } : {}),
              limit: '20',
              surface: 'palette',
              ...(rankingOrgId ? { activeOrgId: rankingOrgId } : {}),
            },
          }),
    fallbackMessage: 'Could not search your workspace.',
    options: {
      placeholderData: (previous, previousQuery) => {
        const previousKey = previousQuery?.queryKey;
        return previousKey?.[1] === scope && previousKey[2] === (activeOrgId ?? 'all')
          ? previous
          : undefined;
      },
    },
  });

  const toResultItem = useCallback(
    (hit: SearchResult): PaletteItem =>
      searchResultToPaletteItem(hit, {
        close,
        orgName,
        navigate: (href) => {
          router.push(href);
        },
      }),
    [close, orgName, router],
  );

  const cachedPeople = useCachedPersonSearch(
    open ? (orgFilter ? [orgFilter] : orgs.map((org) => org.id)) : [],
    query,
  );
  const results = useMemo<readonly PaletteItem[]>(
    () => mergeCachedPeople(searchQ.data?.items ?? [], cachedPeople).map(toResultItem),
    [searchQ.data, cachedPeople, toResultItem],
  );

  // Neither signal is gated on there being a query: with an empty box the same request is still
  // in flight, fetching recents, and a silent failure there would read as "you have nothing".
  return { results, loading: searchQ.pending, error: searchQ.error, hasQuery };
}
