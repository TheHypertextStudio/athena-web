import { describe, expect, it } from 'vitest';

import { InMemoryNotionWorkspace } from '../src/notion/adapters/notion-workspace-in-memory';
import {
  discoverNotionRows,
  discoverNotionTemplates,
  discoverNotionViews,
  type NotionDiscoveryRequest,
} from '../src/notion/adapters/notion-workspace-pages';
import { NotionWorkspaceClient } from '../src/notion/adapters/notion-workspace-sdk';
import {
  discoveryListComplete,
  discoveryProperty,
  discoveryTitle,
} from '../src/notion/adapters/notion-workspace-values';
import { ProviderError } from '../src/provider-error';

/** One recorded discovery read. */
interface RecordedRead {
  readonly path: string;
  readonly method: 'get' | 'post';
  readonly body: Record<string, unknown> | undefined;
}

/** Answer reads from an ordered script and record every request. */
function scripted(responses: readonly Record<string, unknown>[]): {
  readonly request: NotionDiscoveryRequest;
  readonly reads: RecordedRead[];
} {
  const reads: RecordedRead[] = [];
  let next = 0;
  const request: NotionDiscoveryRequest = async (path, method, body) => {
    reads.push({ path, method, body });
    const response = responses[Math.min(next, responses.length - 1)];
    next += 1;
    return response ?? {};
  };
  return { request, reads };
}

/** Build a complete page row whose title property uses the given property id. */
function page(id: string, title = 'Row'): Record<string, unknown> {
  return {
    object: 'page',
    id,
    last_edited_time: '2026-10-27T12:00:00.000Z',
    in_trash: false,
    properties: { Name: { id: 'title', title: [{ plain_text: title }] } },
  };
}

/** A JSON provider response with the given HTTP status. */
function providerResponse(status: number, body: object): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

describe('Notion discovery value normalization', () => {
  it('reads plain text, falls back to text content, and ignores non-list titles', () => {
    expect(discoveryTitle('Work')).toBe('');
    expect(
      discoveryTitle([{ plain_text: 'Board ' }, { text: { content: 'minutes' } }, { other: 1 }]),
    ).toBe('Board minutes');
  });

  it('rejects definitions without an identity or a relation target', () => {
    expect(discoveryProperty('Name', { type: 'title' })).toBeNull();
    expect(discoveryProperty('Name', { id: 'title' })).toBeNull();
    expect(discoveryProperty('Project', { id: 'p', type: 'relation', relation: {} })).toBeNull();
  });

  it('marks computed properties read-only and keeps status options with their groups', () => {
    expect(discoveryProperty('Total', { id: 'f', type: 'formula', formula: {} })).toMatchObject({
      readOnly: true,
      relation: null,
      options: [],
    });
    expect(
      discoveryProperty('State', {
        id: 's',
        type: 'status',
        status: {
          options: [{ id: 'todo', name: 'To do' }, { id: 'done', name: 7 }, { name: 'No id' }],
          groups: [
            { name: 'Open', option_ids: ['todo', 3] },
            { name: 'Closed', option_ids: 'done' },
            { option_ids: ['done'] },
          ],
        },
      }),
    ).toMatchObject({
      readOnly: false,
      options: [
        { id: 'todo', name: 'To do', group: 'Open' },
        { id: 'done', name: '', group: '' },
      ],
    });
  });

  it('completes a list only at an explicit end without a cursor or gaps', () => {
    expect(discoveryListComplete({ has_more: false, next_cursor: null }, false)).toBe(true);
    expect(discoveryListComplete({ has_more: false, next_cursor: null }, true)).toBe(false);
    expect(discoveryListComplete({ has_more: true, next_cursor: null }, false)).toBe(false);
    expect(discoveryListComplete({ has_more: false, next_cursor: 'more' }, false)).toBe(false);
  });
});

describe('Notion discovery page reads', () => {
  it('follows row continuations and stops at a repeated cursor', async () => {
    const { request, reads } = scripted([
      { results: [page('a')], has_more: true, next_cursor: 'c1' },
      { results: [page('b')], has_more: true, next_cursor: 'c1' },
    ]);
    const rows = await discoverNotionRows(request, 'source', 'title');
    expect(rows).toMatchObject({ state: 'partial', nextCursor: 'c1' });
    expect(rows.items.map((row) => row.pageId)).toEqual(['a', 'b']);
    expect(reads).toHaveLength(2);
    expect(reads[1]?.body).toMatchObject({ start_cursor: 'c1' });
  });

  it('keeps rows partial for malformed results, unidentified rows, or a missing cursor', async () => {
    expect(
      await discoverNotionRows(scripted([{ results: 'none' }]).request, 'source', 'title'),
    ).toMatchObject({ state: 'partial', items: [] });
    expect(
      await discoverNotionRows(
        scripted([{ results: [page('a'), { object: 'database', id: 'd' }] }]).request,
        'source',
        'title',
      ),
    ).toMatchObject({ state: 'partial', items: [{ pageId: 'a' }] });
    expect(
      await discoverNotionRows(
        scripted([{ results: [page('a')], has_more: true, next_cursor: null }]).request,
        'source',
        'title',
      ),
    ).toMatchObject({ state: 'partial', nextCursor: null });
  });

  it('records unknown row facts as gaps rather than inventing them', async () => {
    const rows = await discoverNotionRows(
      scripted([
        {
          results: [{ object: 'page', id: 'bare', in_trash: 'no', properties: {} }],
          has_more: false,
          next_cursor: null,
        },
      ]).request,
      'source',
      'title',
    );
    expect(rows).toMatchObject({
      state: 'partial',
      items: [{ pageId: 'bare', title: null, lastEditedTime: null, inTrash: null }],
    });
  });

  it('reads at most twenty views and names unknown view metadata neutrally', async () => {
    const listed = Array.from({ length: 21 }, (_, index) => ({ id: `view_${String(index)}` }));
    const { request, reads } = scripted([
      { results: listed, has_more: false, next_cursor: null },
      { name: 42 },
    ]);
    const views = await discoverNotionViews(request, 'source');
    expect(views.state).toBe('partial');
    expect(views.items).toHaveLength(20);
    expect(views.items[0]).toEqual({ id: 'view_0', name: '', type: 'unknown' });
    expect(reads[0]?.path).toBe('views?data_source_id=source');
  });

  it('continues a view list on an existing query string and stops at a nameless view', async () => {
    const { request, reads } = scripted([
      { results: [{ id: 'v1' }], has_more: true, next_cursor: 'next' },
      { results: [{ name: 'No id' }], has_more: false, next_cursor: null },
      { name: 'Board', type: 'board' },
    ]);
    const views = await discoverNotionViews(request, 'source');
    expect(reads[1]?.path).toBe('views?data_source_id=source&start_cursor=next');
    expect(views).toMatchObject({ state: 'partial', items: [{ id: 'v1', type: 'board' }] });
  });

  it('keeps malformed view and template lists partial', async () => {
    expect(
      await discoverNotionViews(scripted([{ results: null }]).request, 'source'),
    ).toMatchObject({ state: 'partial', items: [] });
    expect(
      await discoverNotionTemplates(
        scripted([{ templates: [{}], has_more: false, next_cursor: null }]).request,
        'source',
      ),
    ).toMatchObject({ state: 'partial', items: [] });
  });

  it('preserves default template identities and pages templates without a query string', async () => {
    const { request, reads } = scripted([
      {
        templates: [{ id: 't1', name: 'Brief', is_default: true }],
        has_more: true,
        next_cursor: 'n',
      },
      { templates: [{ id: 't2', name: 3 }], has_more: false, next_cursor: null },
    ]);
    const templates = await discoverNotionTemplates(request, 'source');
    expect(reads[1]?.path).toBe('data_sources/source/templates?start_cursor=n');
    expect(templates).toMatchObject({
      state: 'complete',
      items: [
        { id: 't1', name: 'Brief', isDefault: true },
        { id: 't2', name: '', isDefault: false },
      ],
    });
  });

  it('stops a template list after five pages', async () => {
    const pages = Array.from({ length: 5 }, (_, index) => ({
      templates: [],
      has_more: true,
      next_cursor: `n${String(index)}`,
    }));
    const { request, reads } = scripted(pages);
    expect(await discoverNotionTemplates(request, 'source')).toMatchObject({
      state: 'partial',
      nextCursor: 'n4',
    });
    expect(reads).toHaveLength(5);
  });
});

describe('Notion in-memory discovery', () => {
  it('lists seeded identities and reports unknown sources as unavailable', async () => {
    const reader = new InMemoryNotionWorkspace({ workspaceId: 'local', sources: [] });
    expect(await reader.identifyWorkspace()).toEqual({
      workspaceId: 'local',
      botId: 'local-discovery-bot',
    });
    expect(await reader.listSources()).toEqual({
      state: 'complete',
      hasGaps: false,
      nextCursor: null,
      items: [],
    });
    expect(await reader.discoverSource('missing')).toMatchObject({
      sourceId: 'missing',
      access: 'unavailable',
    });
  });
});

describe('Notion SDK discovery failures', () => {
  it('rejects a request budget outside the supported range', () => {
    expect(() => new NotionWorkspaceClient('test-token', undefined, { maxRequests: 0 })).toThrow(
      RangeError,
    );
    expect(() => new NotionWorkspaceClient('test-token', undefined, { maxRequests: 1.5 })).toThrow(
      RangeError,
    );
  });

  it('classifies authorization, provider and local failures by kind', async () => {
    const unauthorized: typeof fetch = async () =>
      providerResponse(401, { object: 'error', code: 'unauthorized', message: 'detail' });
    await expect(
      new NotionWorkspaceClient('test-token', unauthorized).identifyWorkspace(),
    ).rejects.toMatchObject({ kind: 'auth', status: 401 });

    const invalid: typeof fetch = async () =>
      providerResponse(400, { object: 'error', code: 'validation_error', message: 'detail' });
    await expect(
      new NotionWorkspaceClient('test-token', invalid).listSources('cursor'),
    ).rejects.toMatchObject({ kind: 'provider', status: 400 });
    await expect(
      new NotionWorkspaceClient('test-token', invalid).discoverSource('source'),
    ).rejects.toBeInstanceOf(ProviderError);

    const anonymous: typeof fetch = async () => providerResponse(200, { bot: {} });
    await expect(
      new NotionWorkspaceClient('test-token', anonymous).identifyWorkspace(),
    ).rejects.toMatchObject({ kind: 'network' });
  });

  it('reports a workspace without an identity and a malformed source search', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      return url.pathname.endsWith('/users/me')
        ? providerResponse(200, { id: 'bot', bot: {} })
        : providerResponse(200, { results: 'none' });
    };
    const reader = new NotionWorkspaceClient('test-token', fetchImpl);
    expect(await reader.identifyWorkspace()).toEqual({ botId: 'bot', workspaceId: null });
    expect(await reader.listSources()).toEqual({
      state: 'partial',
      hasGaps: true,
      items: [],
      nextCursor: null,
    });
  });

  it('records skipped search results as gaps', async () => {
    const fetchImpl: typeof fetch = async () =>
      providerResponse(200, {
        results: [
          { object: 'page', id: 'p' },
          { object: 'data_source', id: 's' },
        ],
        has_more: false,
        next_cursor: null,
      });
    expect(await new NotionWorkspaceClient('test-token', fetchImpl).listSources()).toMatchObject({
      state: 'partial',
      hasGaps: true,
      items: [{ sourceId: 's', databaseId: null }],
    });
  });

  it('keeps a source without a title property partial and optional metadata unavailable', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('/data_sources/source'))
        return providerResponse(200, {
          object: 'data_source',
          id: 'source',
          title: [],
          properties: { Notes: { id: 'n', type: 'rich_text', rich_text: {} }, Broken: {} },
        });
      return providerResponse(404, { object: 'error', code: 'object_not_found', message: 'x' });
    };
    const source = await new NotionWorkspaceClient('test-token', fetchImpl).discoverSource(
      'source',
    );
    expect(source).toMatchObject({
      access: 'available',
      schemaState: 'partial',
      databaseId: null,
      records: { state: 'partial', items: [] },
      views: { state: 'unavailable' },
      templates: { state: 'unavailable' },
    });
  });

  it('refuses a source whose provider identity differs from the request', async () => {
    const fetchImpl: typeof fetch = async () =>
      providerResponse(200, { object: 'data_source', id: 'other', properties: {} });
    await expect(
      new NotionWorkspaceClient('test-token', fetchImpl).discoverSource('source'),
    ).rejects.toMatchObject({ kind: 'network' });
  });

  it('rethrows optional metadata failures other than missing access', async () => {
    const fetchImpl: typeof fetch = async (input) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('/data_sources/source'))
        return providerResponse(200, { object: 'data_source', id: 'source', properties: {} });
      return providerResponse(400, { object: 'error', code: 'validation_error', message: 'x' });
    };
    await expect(
      new NotionWorkspaceClient('test-token', fetchImpl).discoverSource('source'),
    ).rejects.toMatchObject({ kind: 'provider', status: 400 });
  });
});
