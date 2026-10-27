import { describe, expect, it } from 'vitest';

import { NotionWorkspaceClient } from '../src/notion/adapters/notion-workspace-sdk';

/** Parse a read request body while keeping the fetch fixture narrowly typed. */
function requestBody(init?: RequestInit): Record<string, unknown> {
  return JSON.parse(typeof init?.body === 'string' ? init.body : '{}') as Record<string, unknown>;
}

/** A synthetic transport that rejects any attempt to mutate provider content. */
function transport() {
  const calls: { method: string; path: string; body: Record<string, unknown> }[] = [];
  const fetchImpl: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : input);
    const method = init?.method ?? 'GET';
    const body = requestBody(init);
    calls.push({ method, path: url.pathname, body });
    const operation = `${method} ${url.pathname.replace(/^\/v1/, '')}`;
    let result: object;
    if (operation === 'GET /users/me') {
      result = {
        object: 'user',
        id: 'bot_one',
        type: 'bot',
        bot: { workspace_id: 'workspace_one' },
      };
    } else if (operation === 'POST /search') {
      result = {
        results: [
          {
            object: 'data_source',
            id: 'source_one',
            parent: { database_id: 'database_one' },
            title: [{ plain_text: 'Work' }],
          },
        ],
        has_more: false,
        next_cursor: null,
      };
    } else if (operation === 'GET /data_sources/source_one') {
      result = {
        object: 'data_source',
        id: 'source_one',
        parent: { database_id: 'database_one' },
        title: [{ plain_text: 'Work' }],
        properties: {
          Name: { id: 'title', type: 'title', title: {} },
          Project: {
            id: 'project_property',
            type: 'relation',
            relation: {
              data_source_id: 'source_projects',
              type: 'dual_property',
              dual_property: { synced_property_id: 'tasks_property' },
            },
          },
        },
      };
    } else if (operation === 'POST /data_sources/source_one/query') {
      expect(url.searchParams.getAll('filter_properties')).toEqual(['title']);
      result =
        body['start_cursor'] === 'next'
          ? { results: [], has_more: false, next_cursor: null }
          : {
              results: [
                {
                  object: 'page',
                  id: 'page_one',
                  last_edited_time: '2026-10-27T12:00:00.000Z',
                  in_trash: false,
                  properties: {
                    Name: { id: 'title', type: 'title', title: [{ plain_text: 'A task' }] },
                  },
                },
              ],
              has_more: true,
              next_cursor: 'next',
            };
    } else if (operation === 'GET /views') {
      expect(url.searchParams.get('data_source_id')).toBe('source_one');
      result = { results: [], has_more: false, next_cursor: null };
    } else if (operation === 'GET /data_sources/source_one/templates') {
      result = { templates: [], has_more: false, next_cursor: null };
    } else {
      throw new Error(`Unexpected provider operation: ${method} ${url.pathname}`);
    }
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'content-type': 'application/json' },
    });
  };
  return { calls, fetchImpl };
}

describe('Notion workspace read-only SDK adapter', () => {
  it('normalizes the provider workspace UUID before identity comparison', async () => {
    const fetchImpl: typeof fetch = async () =>
      new Response(
        JSON.stringify({ id: 'bot', bot: { workspace_id: 'ABCDEF0123456789ABCDEF0123456789' } }),
        { headers: { 'content-type': 'application/json' } },
      );
    expect(
      await new NotionWorkspaceClient('test-token', fetchImpl).identifyWorkspace(),
    ).toMatchObject({ workspaceId: 'abcdef01-2345-6789-abcd-ef0123456789' });
  });

  it('reports a request ceiling as pending discovery rather than revoked access', async () => {
    const { calls, fetchImpl } = transport();
    const source = await new NotionWorkspaceClient('test-token', fetchImpl, {
      maxRequests: 1,
    }).discoverSource('source_one');
    expect(source.access).toBe('pending');
    expect(source.records.state).toBe('partial');
    expect(calls).toHaveLength(1);
  });

  it('does not claim complete rows when pagination contradicts its continuation', async () => {
    const base = transport();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('/query'))
        return new Response(
          JSON.stringify({ results: [], has_more: false, next_cursor: 'unread' }),
          { headers: { 'content-type': 'application/json' } },
        );
      return base.fetchImpl(input, init);
    };
    const source = await new NotionWorkspaceClient('test-token', fetchImpl).discoverSource(
      'source_one',
    );
    expect(source.records).toMatchObject({ state: 'partial', nextCursor: 'unread' });
  });
  it.each(['search', 'query'])(
    'preserves provider truncation in %s responses',
    async (endpoint) => {
      const base = transport();
      const fetchImpl: typeof fetch = async (input, init) => {
        const url = new URL(input instanceof Request ? input.url : input);
        if (url.pathname.endsWith(`/${endpoint}`))
          return new Response(
            JSON.stringify({
              results: [],
              has_more: false,
              next_cursor: null,
              request_status: {
                type: 'incomplete',
                incomplete_reason: 'query_result_limit_reached',
              },
            }),
            { headers: { 'content-type': 'application/json' } },
          );
        return base.fetchImpl(input, init);
      };
      const reader = new NotionWorkspaceClient('test-token', fetchImpl);
      const result =
        endpoint === 'search'
          ? await reader.listSources()
          : (await reader.discoverSource('source_one')).records;
      expect(result.state).toBe('partial');
    },
  );

  it('preserves a partial row identity without claiming the row was fully inspected', async () => {
    const base = transport();
    const fetchImpl: typeof fetch = async (input, init) => {
      const url = new URL(input instanceof Request ? input.url : input);
      if (url.pathname.endsWith('/query'))
        return new Response(
          JSON.stringify({
            results: [{ object: 'page', id: 'page_partial' }],
            has_more: false,
            next_cursor: null,
          }),
          { headers: { 'content-type': 'application/json' } },
        );
      return base.fetchImpl(input, init);
    };
    const result = (
      await new NotionWorkspaceClient('test-token', fetchImpl).discoverSource('source_one')
    ).records;
    expect(result.state).toBe('partial');
    expect(result.items).toContainEqual(expect.objectContaining({ pageId: 'page_partial' }));
  });

  it('identifies the provider workspace and enumerates data sources without creating content', async () => {
    const { calls, fetchImpl } = transport();
    const reader = new NotionWorkspaceClient('test-token', fetchImpl);
    expect(await reader.identifyWorkspace()).toEqual({
      workspaceId: 'workspace_one',
      botId: 'bot_one',
    });
    expect(await reader.listSources()).toMatchObject({
      state: 'complete',
      items: [{ sourceId: 'source_one', databaseId: 'database_one' }],
    });
    expect(calls.map((call) => call.method)).toEqual(['GET', 'POST']);
    expect(calls[1]?.body).toMatchObject({ filter: { property: 'object', value: 'data_source' } });
  });

  it('reads complete title-only rows and reciprocal property identities, preserving opaque layouts', async () => {
    const { calls, fetchImpl } = transport();
    const source = await new NotionWorkspaceClient('test-token', fetchImpl).discoverSource(
      'source_one',
    );
    expect(source.records).toMatchObject({
      state: 'complete',
      nextCursor: null,
      items: [{ pageId: 'page_one', title: 'A task' }],
    });
    expect(source.properties).toContainEqual(
      expect.objectContaining({
        id: 'project_property',
        relation: { targetSourceId: 'source_projects', syncedPropertyId: 'tasks_property' },
      }),
    );
    expect(source.layout).toBe('unsupported');
    expect(calls.filter((call) => call.path.endsWith('/query'))).toHaveLength(2);
    expect(calls.every((call) => call.method === 'GET' || call.path.endsWith('/query'))).toBe(true);
  });

  it('reports lost source access without turning it into a complete empty source', async () => {
    const denied: typeof fetch = async () =>
      new Response(
        JSON.stringify({
          object: 'error',
          code: 'object_not_found',
          message: 'private provider detail',
        }),
        { status: 404, headers: { 'content-type': 'application/json' } },
      );
    const result = await new NotionWorkspaceClient('test-token', denied).discoverSource(
      'source_lost',
    );
    expect(result.access).toBe('unavailable');
    expect(result.schemaState).toBe('unavailable');
    expect(result.records.state).toBe('unavailable');
    expect(JSON.stringify(result)).not.toContain('private provider detail');
  });
});
