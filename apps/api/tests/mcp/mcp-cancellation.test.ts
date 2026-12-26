import { Hono } from 'hono';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import type * as DemoAdmission from '../../src/lib/demo-admission';

let activeSignal: AbortSignal | null = null;
let slowToolStarted!: Promise<void>;
let markSlowToolStarted!: () => void;

function resetSlowTool(): void {
  activeSignal = null;
  slowToolStarted = new Promise((resolve) => {
    markSlowToolStarted = resolve;
  });
}

resetSlowTool();

vi.mock('@docket/auth/demo-budget', async (importOriginal) => ({
  ...(await importOriginal<Record<string, unknown>>()),
  consumeDemoBudget: vi.fn(async () => null),
}));

vi.mock('../../src/mcp/auth', () => ({
  resolveMcpContext: vi.fn(async () => ({
    principal: {
      kind: 'user',
      userId: 'user_test',
      userName: 'Ada',
      userEmail: 'ada@example.com',
    },
    scopes: ['work:read', 'work:write', 'agents:run', 'connectors:link'],
  })),
}));

// Admission belongs to the authenticated identity fixture; this suite isolates transport cancellation.
vi.mock('../../src/lib/demo-admission', async (importOriginal) => ({
  ...(await importOriginal<typeof DemoAdmission>()),
  admitDemoRequest: vi.fn(async () => null),
}));

vi.mock('../../src/mcp/tools', () => ({
  registerTools: vi.fn((server: { registerTool: (...args: unknown[]) => void }) => {
    server.registerTool(
      'slow_tool',
      {
        title: 'Slow tool',
        inputSchema: {},
        annotations: {
          readOnlyHint: true,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
      },
      async (_input: unknown, extra: { signal: AbortSignal }) => {
        activeSignal = extra.signal;
        markSlowToolStarted();
        await new Promise<void>((resolve) => {
          extra.signal.addEventListener(
            'abort',
            () => {
              resolve();
            },
            { once: true },
          );
        });
        return { content: [{ type: 'text', text: 'aborted' }] };
      },
    );
  }),
}));

vi.mock('../../src/mcp/resources', () => ({ registerResources: vi.fn() }));
vi.mock('../../src/mcp/prompts', () => ({ registerPrompts: vi.fn() }));

import type { mcpHandler as McpHandler } from '../../src/mcp/server';
import { registerTools } from '../../src/mcp/tools';

let mcpHandler!: typeof McpHandler;

beforeAll(async () => {
  mcpHandler = (await import('../../src/mcp/server')).mcpHandler;
});

function mcpApp(): Hono {
  const app = new Hono();
  app.on(['POST', 'GET'], '/mcp', mcpHandler);
  return app;
}

const JSON_HEADERS = {
  'content-type': 'application/json',
  accept: 'application/json, text/event-stream',
  'mcp-protocol-version': '2025-11-25',
};

function timeout<T>(ms: number, value: T): Promise<T> {
  return new Promise((resolve) => {
    setTimeout(() => {
      resolve(value);
    }, ms);
  });
}

describe('/mcp cancellation notifications', () => {
  it('aborts an active request and does not emit its response afterward', async () => {
    resetSlowTool();
    const app = mcpApp();
    const original = await app.request('/mcp', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        jsonrpc: '2.0',
        id: 'req-1',
        method: 'tools/call',
        params: { name: 'slow_tool', arguments: {} },
      }),
    });
    expect(original.status).toBe(200);

    await slowToolStarted;
    expect(activeSignal?.aborted).toBe(false);

    const cancellation = await app.request('/mcp', {
      method: 'POST',
      headers: JSON_HEADERS,
      body: JSON.stringify({
        jsonrpc: '2.0',
        method: 'notifications/cancelled',
        params: { requestId: 'req-1', reason: 'test requested cancellation' },
      }),
    });

    expect(cancellation.status).toBe(202);
    expect(activeSignal?.aborted).toBe(true);
    await expect(Promise.race([original.text(), timeout(250, '__timeout__')])).resolves.toBe('');
  });
});

describe('/mcp notifications that need no answer', () => {
  const post = (body: unknown): Promise<Response> =>
    Promise.resolve(
      mcpApp().request('/mcp', {
        method: 'POST',
        headers: JSON_HEADERS,
        body: JSON.stringify(body),
      }),
    );
  const rootsChanged = { jsonrpc: '2.0', method: 'notifications/roots/list_changed' };

  it.each([
    ['one notification', rootsChanged],
    ['a batch of them', [rootsChanged, { jsonrpc: '2.0', method: 'notifications/initialized' }]],
  ])('accepts %s without registering any tools', async (_name, body) => {
    vi.mocked(registerTools).mockClear();
    const response = await post(body);

    expect(response.status).toBe(202);
    expect(await response.text()).toBe('');
    expect(registerTools).not.toHaveBeenCalled();
  });

  it.each([
    ['a request', { jsonrpc: '2.0', id: 1, method: 'tools/list' }],
    ['a batch that holds a request', [rootsChanged, { jsonrpc: '2.0', id: 2, method: 'ping' }]],
  ])('still answers %s', async (_name, body) => {
    vi.mocked(registerTools).mockClear();
    expect(await (await post(body)).text()).toContain('"id":');
    expect(registerTools).toHaveBeenCalledOnce();
  });
});
