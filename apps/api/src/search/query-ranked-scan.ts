import { searchWorkTemplateCondition } from './work-template-filter';
/**
 * `@docket/api` — the keyset-batched candidate scan behind ranked search.
 */
import { and, asc, getTableColumns, gt, ilike, inArray, isNull, or, sql } from 'drizzle-orm';

import type { SearchOut } from '../contracts/search';
import { addFacetCountRow, createFacetCounts, facetSummaries } from './query-facets';
import { filterRow } from './query-filters';
import { scoreRow } from './query-scoring';
import { compareCursor, compareScoredRows, type CursorShape } from './query-cursor';
import {
  documentVisibilityCondition,
  filterVisibleRows,
  type CallerOrgAccess,
} from './query-visibility';
import type { ScoredRow, SearchAbortSignal, SearchQueryParams } from './query-types';

/** Rows in the first batch. A specific query usually fits here and never reads a second one. */
const SEARCH_FIRST_BATCH_SIZE = 250;

/** Rows in every later batch, so a broad query pays for fewer round trips. At most two are held. */
const SEARCH_LATER_BATCH_SIZE = 1000;

interface RankedCandidateScanInput {
  ownerUserId: string | null;
  orgIds: readonly string[];
  query: string;
  includeArchived: boolean;
  params: SearchQueryParams;
  accessByOrg: ReadonlyMap<string, CallerOrgAccess>;
  activeOrgId: string | null;
  fromTime: number | null;
  toTime: number | null;
  cursor: CursorShape | null;
  rankedAt: number;
  limit: number;
  signal: SearchAbortSignal | undefined;
}

/**
 * Scan every matching candidate through bounded batches while retaining only rows this page can
 * return.
 *
 * @remarks
 * Exact relevance ordering requires considering the complete visible corpus because relationship
 * and recency boosts are application-owned. The scan therefore keyset-pages the database by id,
 * applies permissions per batch, and keeps at most `limit + 1` scored rows in memory. Palette
 * diversity keeps at most `limit` rows per kind, which is sufficient to reproduce the existing
 * cap without retaining the corpus. One extra row per kind preserves the continuation signal.
 * Facet counts accumulate as numbers rather than result rows.
 */
export async function scanRankedCandidates(
  input: RankedCandidateScanInput,
): Promise<{ scored: readonly ScoredRow[]; facets: SearchOut['facets'] }> {
  const diverse = input.params.surface === 'palette' && input.cursor === null;
  const best = new Map<string, ScoredRow[]>();
  const globalKey = '__global__';
  const facetCounts = createFacetCounts();
  const load = (afterId: string | undefined, limit: number) =>
    loadCandidateRows({
      ownerUserId: input.ownerUserId,
      orgIds: input.orgIds,
      query: input.query,
      includeArchived: input.includeArchived,
      ...candidateFilters(input.params),
      afterId,
      limit,
    });
  let limit = SEARCH_FIRST_BATCH_SIZE;
  throwIfSearchAborted(input.signal);
  let candidates = await load(undefined, limit);

  while (candidates.length > 0) {
    throwIfSearchAborted(input.signal);
    const hasMore = candidates.length === limit;
    // The next page needs only this page's last id, so it loads while this page is authorized.
    // Nothing from it is scored until its own turn through the same permission filter.
    const [visible, following] = await Promise.all([
      filterVisibleRows(candidates, {
        ownerUserId: input.ownerUserId,
        accessByOrg: input.accessByOrg,
      }),
      hasMore ? load(candidates.at(-1)?.id, SEARCH_LATER_BATCH_SIZE) : Promise.resolve([]),
    ]);
    throwIfSearchAborted(input.signal);
    for (const row of visible.rows) {
      if (!filterRow(row, input.params, input.fromTime, input.toTime)) continue;
      const scored = scoreRow(row, input.query, {
        activeOrgId: input.activeOrgId,
        ownerUserId: input.ownerUserId,
        callerActorId: row.organizationId
          ? (input.accessByOrg.get(row.organizationId)?.actorId ?? null)
          : null,
        activityRecipient: visible.recipientEventIds.has(row.entityId),
        rankedAt: input.rankedAt,
      });
      if (!scored || (input.cursor && compareCursor(scored, input.cursor) <= 0)) continue;
      addFacetCountRow(facetCounts, scored.row);
      const key = diverse ? scored.row.kind : globalKey;
      const rows = best.get(key) ?? [];
      keepBestScored(rows, scored, input.limit + 1);
      best.set(key, rows);
    }

    candidates = following;
    limit = SEARCH_LATER_BATCH_SIZE;
  }

  const scored = [...best.values()].flat().sort(compareScoredRows);
  return { scored, facets: facetSummaries(facetCounts) };
}

/** Stop between bounded search batches after the HTTP request has been abandoned. */
function throwIfSearchAborted(signal: SearchAbortSignal | undefined): void {
  if (!signal?.aborted) return;
  if (signal.reason instanceof Error) throw signal.reason;
  const error = new Error('Search request aborted.');
  error.name = 'AbortError';
  throw error;
}

/** Retain the best `max` rows in-place. */
function keepBestScored(rows: ScoredRow[], candidate: ScoredRow, max: number): void {
  rows.push(candidate);
  rows.sort(compareScoredRows);
  if (rows.length > max) rows.pop();
}

/** Escape PostgreSQL `LIKE` metacharacters so search input is always literal text. */
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

async function loadCandidateRows(input: {
  ownerUserId: string | null;
  orgIds: readonly string[];
  query: string;
  includeArchived: boolean;
  kinds: readonly string[];
  families: readonly string[];
  sources: readonly string[];
  ids: readonly string[];
  workTypeIds: readonly string[];
  afterId: string | undefined;
  limit: number;
}) {
  const schema = await import('@docket/db');
  const pattern = `%${escapeLikePattern(input.query)}%`;
  const { textVector, ...document } = getTableColumns(schema.searchDocument);
  const tsQuery = sql`plainto_tsquery('simple', ${input.query})`;
  const fullTextMatch = sql`${textVector} @@ ${tsQuery}`;
  const conditions = [
    documentVisibilityCondition(schema.searchDocument, input.ownerUserId, input.orgIds),
    searchWorkTemplateCondition(schema.searchDocument.facet, input.workTypeIds),
    or(
      fullTextMatch,
      ilike(schema.searchDocument.title, pattern),
      ilike(schema.searchDocument.summary, pattern),
      ilike(schema.searchDocument.body, pattern),
    ),
  ];
  if (!input.includeArchived) conditions.push(isNull(schema.searchDocument.archivedAt));
  if (input.kinds.length > 0) {
    conditions.push(inArray(schema.searchDocument.kind, [...input.kinds] as 'task'[]));
  }
  if (input.families.length > 0) {
    conditions.push(inArray(schema.searchDocument.family, [...input.families] as 'work'[]));
  }
  if (input.sources.length > 0) {
    conditions.push(inArray(schema.searchDocument.sourceSystem, [...input.sources] as 'docket'[]));
  }
  if (input.ids.length > 0)
    conditions.push(inArray(schema.searchDocument.entityId, [...input.ids]));
  if (input.afterId) conditions.push(gt(schema.searchDocument.id, input.afterId));
  const rows = await schema.db
    .select({
      document,
      textRank: sql<number>`ts_rank_cd(${textVector}, ${tsQuery})`,
    })
    .from(schema.searchDocument)
    .where(and(...conditions))
    .orderBy(asc(schema.searchDocument.id))
    .limit(input.limit);
  return rows.map((row) => ({ ...row.document, textRank: row.textRank || 0 }));
}

function candidateFilters(params: SearchQueryParams) {
  return {
    kinds: params.kinds ?? [],
    families: params.families ?? [],
    sources: params.sources ?? [],
    ids: params.ids ?? [],
    workTypeIds: params.workTypeIds ?? [],
  };
}
