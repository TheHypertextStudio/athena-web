/** Official-SDK-backed adoption reader with no provider mutation capability. */
import { Client, isHTTPResponseError, isNotionClientError } from '@notionhq/client';

import { NOTION_API_VERSION } from '../api-contract';
import { ProviderError } from '../../provider-error';
import { NotionWorkspaceSource, type NotionWorkspaceSourceRef } from '../workspace/contract';
import type { NotionWorkspacePort, NotionWorkspaceSourcePage } from '../workspace/port';
import { normalizeNotionId } from '../workspace/identity';
import {
  discoverNotionRows,
  discoverNotionTemplates,
  discoverNotionViews,
  type NotionDiscoveryRequest,
} from './notion-workspace-pages';
import {
  discoveryHasGaps,
  discoveryListComplete,
  discoveryProperty,
  discoveryRecord,
  discoveryString,
  discoveryTitle,
  unavailableNotionSource,
} from './notion-workspace-values';

/** A local request ceiling is deferred discovery, not proof that provider access was revoked. */
class NotionReadBudgetError extends Error {}

/** Translate diagnostics into the existing stable failure contract without exposing provider prose. */
function discoveryFailure(error: unknown): ProviderError<'notion'> {
  if (!isNotionClientError(error))
    return new ProviderError('Notion discovery failed', {
      provider: 'notion',
      kind: 'network',
      cause: error,
    });
  const status = isHTTPResponseError(error) ? error.status : undefined;
  const kind =
    status === 401 || status === 403 ? 'auth' : status === 429 ? 'rate_limit' : 'provider';
  return new ProviderError('Notion discovery failed', {
    provider: 'notion',
    kind,
    ...(status === undefined ? {} : { status }),
    cause: error,
  });
}

/** Read metadata independently so a missing optional capability cannot erase an accessible schema. */
async function optionalMetadata<T>(read: () => Promise<T>, unavailable: T): Promise<T> {
  try {
    return await read();
  } catch (error) {
    if (isHTTPResponseError(error) && (error.status === 403 || error.status === 404))
      return unavailable;
    throw error;
  }
}

/** Normalize a search result without guessing its entity kind from the title. */
function sourceRef(raw: unknown): NotionWorkspaceSourceRef | null {
  const source = discoveryRecord(raw);
  const sourceId = discoveryString(source['id']);
  if (!sourceId || source['object'] !== 'data_source') return null;
  const databaseId = discoveryString(discoveryRecord(source['parent'])['database_id']);
  return {
    sourceId: normalizeNotionId(sourceId),
    databaseId: databaseId ? normalizeNotionId(databaseId) : null,
    title: discoveryTitle(source['title']),
  };
}

/** Request budget for one {@link NotionWorkspaceClient} discovery pass. */
export interface NotionWorkspaceClientOptions {
  readonly maxRequests?: number;
}

/** Public API adoption discovery. Search/query POSTs are read-only; no write endpoint is exposed. */
export class NotionWorkspaceClient implements NotionWorkspacePort {
  private readonly client: Client;
  private readonly request: NotionDiscoveryRequest;

  /** Construct an isolated reader for one selected OAuth identity. */
  constructor(auth: string, fetchImpl?: typeof fetch, options: NotionWorkspaceClientOptions = {}) {
    this.client = new Client({
      auth,
      notionVersion: NOTION_API_VERSION,
      timeoutMs: 10000,
      retry: { maxRetries: 2 },
      ...(fetchImpl ? { fetch: fetchImpl } : {}),
    });
    const maxRequests = options.maxRequests ?? 150;
    if (!Number.isInteger(maxRequests) || maxRequests < 1 || maxRequests > 300)
      throw new RangeError('Invalid discovery request budget');
    let requests = 0;
    this.request = async (path, method, body) => {
      if (requests++ >= maxRequests) throw new NotionReadBudgetError();
      return discoveryRecord(
        await this.client.request<Record<string, unknown>>({
          path,
          method,
          ...(body ? { body } : {}),
        }),
      );
    };
  }

  /** Check the provider's workspace identity before loading work data. */
  async identifyWorkspace(): Promise<{ workspaceId: string | null; botId: string }> {
    try {
      const result = await this.request('users/me', 'get');
      const botId = discoveryString(result['id']);
      if (!botId) throw new Error('Missing bot identity');
      const workspaceId = discoveryString(discoveryRecord(result['bot'])['workspace_id']);
      return { botId, workspaceId: workspaceId ? normalizeNotionId(workspaceId) : null };
    } catch (error) {
      throw discoveryFailure(error);
    }
  }

  /** List searchable source IDs; incomplete or malformed pagination stays partial. */
  async listSources(cursor?: string): Promise<NotionWorkspaceSourcePage> {
    try {
      const result = await this.request('search', 'post', {
        filter: { property: 'object', value: 'data_source' },
        page_size: 100,
        ...(cursor ? { start_cursor: cursor } : {}),
      });
      if (!Array.isArray(result['results']))
        return { state: 'partial', hasGaps: true, items: [], nextCursor: null };
      const items = result['results'].flatMap((raw: unknown) => {
        const source = sourceRef(raw);
        return source ? [source] : [];
      });
      const nextCursor = discoveryString(result['next_cursor']);
      const hasGaps = items.length !== result['results'].length || discoveryHasGaps(result);
      return {
        state: discoveryListComplete(result, hasGaps) ? 'complete' : 'partial',
        hasGaps,
        items,
        nextCursor,
      };
    } catch (error) {
      throw discoveryFailure(error);
    }
  }

  /** Read schema, bounded title-only rows, native view/template metadata and explicit completeness. */
  async discoverSource(sourceId: string): Promise<NotionWorkspaceSource> {
    sourceId = normalizeNotionId(sourceId);
    try {
      return await this.readSource(sourceId);
    } catch (error) {
      if (error instanceof NotionReadBudgetError) {
        const source = unavailableNotionSource(sourceId);
        return {
          ...source,
          access: 'pending',
          schemaState: 'partial',
          records: { ...source.records, state: 'partial' },
        };
      }
      if (isHTTPResponseError(error) && (error.status === 403 || error.status === 404))
        return unavailableNotionSource(sourceId);
      throw discoveryFailure(error);
    }
  }

  private async readSource(sourceId: string): Promise<NotionWorkspaceSource> {
    const raw = await this.request(`data_sources/${encodeURIComponent(sourceId)}`, 'get');
    const identity = sourceRef(raw);
    if (identity && identity.sourceId !== sourceId) throw new Error('Unexpected source identity');
    const definitions = Object.entries(discoveryRecord(raw['properties']));
    const properties = definitions.flatMap(([name, value]) => {
      const property = discoveryProperty(name, value);
      return property ? [property] : [];
    });
    const titleId = properties.find((property) => property.type === 'title')?.id;
    const records = titleId
      ? await discoverNotionRows(this.request, sourceId, titleId)
      : { state: 'partial' as const, items: [], nextCursor: null };
    const views = await optionalMetadata(() => discoverNotionViews(this.request, sourceId), {
      state: 'unavailable' as const,
      items: [],
      nextCursor: null,
    });
    const templates = await optionalMetadata(
      () => discoverNotionTemplates(this.request, sourceId),
      { state: 'unavailable' as const, items: [], nextCursor: null },
    );
    return NotionWorkspaceSource.parse({
      sourceId,
      databaseId: identity?.databaseId ?? null,
      title: identity?.title ?? '',
      candidateKinds: [],
      access: 'available',
      schemaState:
        identity && titleId && properties.length === definitions.length ? 'complete' : 'partial',
      properties,
      records,
      views,
      templates,
      layout: 'unsupported',
    });
  }
}
