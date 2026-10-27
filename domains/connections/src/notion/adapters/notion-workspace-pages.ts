/** Bounded, explicitly complete provider metadata reads for adoption review. */
import type { NotionWorkspaceSource } from '../workspace/contract';
import {
  discoveryRecord,
  discoveryString,
  discoveryTitle,
  discoveryHasGaps,
  discoveryListComplete,
} from './notion-workspace-values';

/** The discovery transport has no schema/page mutation operation. */
export type NotionDiscoveryRequest = (
  path: string,
  method: 'get' | 'post',
  body?: Record<string, unknown>,
) => Promise<Record<string, unknown>>;

/** Read one bounded list, retaining a continuation instead of claiming a complete census. */
async function readList(
  request: NotionDiscoveryRequest,
  path: string,
  key = 'results',
): Promise<{
  state: 'complete' | 'partial';
  items: Record<string, unknown>[];
  nextCursor: string | null;
}> {
  const items: Record<string, unknown>[] = [];
  let cursor: string | null = null;
  const visited = new Set<string>();
  let hasGaps = false;
  for (let page = 0; page < 5; page++) {
    const query = cursor
      ? `${path.includes('?') ? '&' : '?'}start_cursor=${encodeURIComponent(cursor)}`
      : '';
    const response = await request(`${path}${query}`, 'get');
    if (!Array.isArray(response[key])) return { state: 'partial', items, nextCursor: cursor };
    items.push(...response[key].map(discoveryRecord));
    hasGaps ||= discoveryHasGaps(response);
    cursor = discoveryString(response['next_cursor']);
    if (response['has_more'] === false)
      return {
        state: discoveryListComplete(response, hasGaps) ? 'complete' : 'partial',
        items,
        nextCursor: cursor,
      };
    if (!cursor || visited.has(cursor)) break;
    visited.add(cursor);
  }
  return { state: 'partial', items, nextCursor: cursor };
}

/** Retain only the title property from an identifiable provider row. */
function discoveredRow(
  raw: unknown,
  titleId: string,
): NotionWorkspaceSource['records']['items'][number] | null {
  const row = discoveryRecord(raw);
  const pageId = discoveryString(row['id']);
  if (!pageId || row['object'] !== 'page') return null;
  const title = Object.values(discoveryRecord(row['properties']))
    .map(discoveryRecord)
    .find((property) => property['id'] === titleId);
  return {
    pageId,
    title: Array.isArray(title?.['title']) ? discoveryTitle(title['title']) : null,
    lastEditedTime: discoveryString(row['last_edited_time']),
    inTrash: typeof row['in_trash'] === 'boolean' ? row['in_trash'] : null,
  };
}

/** Keep query projection and continuation consistent across every page. */
function queryRows(
  request: NotionDiscoveryRequest,
  sourceId: string,
  titleId: string,
  cursor: string | null,
): Promise<Record<string, unknown>> {
  return request(
    `data_sources/${encodeURIComponent(sourceId)}/query?filter_properties=${encodeURIComponent(titleId)}`,
    'post',
    { page_size: 100, ...(cursor ? { start_cursor: cursor } : {}) },
  );
}

/** Read only row identities/titles; exclude hidden directory fields from the query response. */
export async function discoverNotionRows(
  request: NotionDiscoveryRequest,
  sourceId: string,
  titleId: string,
): Promise<NotionWorkspaceSource['records']> {
  const items: NotionWorkspaceSource['records']['items'] = [];
  let cursor: string | null = null;
  const visited = new Set<string>();
  let hasGaps = false;
  for (let page = 0; page < 5; page++) {
    const response = await queryRows(request, sourceId, titleId, cursor);
    if (!Array.isArray(response['results'])) return { state: 'partial', items, nextCursor: cursor };
    for (const raw of response['results']) {
      const row = discoveredRow(raw, titleId);
      if (!row) return { state: 'partial', items, nextCursor: cursor };
      items.push(row);
    }
    hasGaps ||=
      discoveryHasGaps(response) ||
      items.some(
        (row) => row.title === null || row.inTrash === null || row.lastEditedTime === null,
      );
    cursor = discoveryString(response['next_cursor']);
    if (response['has_more'] === false)
      return {
        state: discoveryListComplete(response, hasGaps) ? 'complete' : 'partial',
        items,
        nextCursor: cursor,
      };
    if (!cursor || visited.has(cursor)) break;
    visited.add(cursor);
  }
  return { state: 'partial', items, nextCursor: cursor };
}

/** Read view identities and configuration names, without attempting a layout-builder API. */
export async function discoverNotionViews(
  request: NotionDiscoveryRequest,
  sourceId: string,
): Promise<NotionWorkspaceSource['views']> {
  const response = await readList(request, `views?data_source_id=${encodeURIComponent(sourceId)}`);
  const items: NotionWorkspaceSource['views']['items'] = [];
  for (const item of response.items.slice(0, 20)) {
    const id = discoveryString(item['id']);
    if (!id) return { state: 'partial', items, nextCursor: response.nextCursor };
    const view = await request(`views/${encodeURIComponent(id)}`, 'get');
    items.push({
      id,
      name: typeof view['name'] === 'string' ? view['name'] : '',
      type: typeof view['type'] === 'string' ? view['type'] : 'unknown',
    });
  }
  return { ...response, state: response.items.length > 20 ? 'partial' : response.state, items };
}

/** Preserve existing default-template identities without applying or editing a template. */
export async function discoverNotionTemplates(
  request: NotionDiscoveryRequest,
  sourceId: string,
): Promise<NotionWorkspaceSource['templates']> {
  const response = await readList(
    request,
    `data_sources/${encodeURIComponent(sourceId)}/templates`,
    'templates',
  );
  const items: NotionWorkspaceSource['templates']['items'] = [];
  for (const template of response.items) {
    const id = discoveryString(template['id']);
    if (!id) return { state: 'partial', items, nextCursor: response.nextCursor };
    items.push({
      id,
      name: typeof template['name'] === 'string' ? template['name'] : '',
      isDefault: template['is_default'] === true,
    });
  }
  return { ...response, items };
}
