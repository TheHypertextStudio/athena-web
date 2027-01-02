import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { describe, it } from 'node:test';
import { runPlugin, translateDirectiveToSunriseGate } from './gate.mjs';

function startMockMcpServer(handler) {
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) {
      chunks.push(chunk);
    }
    const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    handler(req, res, body);
  });
  return new Promise((resolve) => {
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      resolve({
        url: `http://127.0.0.1:${address.port}/mcp`,
        close: () => new Promise((done) => server.close(done)),
      });
    });
  });
}

describe('curfew-sunrise standalone Docket plugin', () => {
  it('ships a valid sunrise-gate-plugin/1 manifest', async () => {
    const raw = await readFile(new URL('./plugin.json', import.meta.url), 'utf8');
    const manifest = JSON.parse(raw);
    assert.equal(manifest.schemaVersion, 'sunrise-gate-plugin/1');
    assert.equal(manifest.id, 'docket-sunrise');
    assert.equal(manifest.command, 'node');
    assert.deepEqual(manifest.arguments, ['./gate.mjs']);
    assert.equal(manifest.supportsAcknowledge, true);
  });

  it('translates holding and open directive/1 payloads and rejects unknown versions', () => {
    const holding = translateDirectiveToSunriseGate(
      {
        schemaVersion: 'directive/1',
        directiveId: 'dir-1',
        reason: 'Commit today first.',
        plan: [],
        gates: [{ kind: 'day_start', state: 'holding' }],
      },
      { webUrl: 'https://docket.example' },
    );
    assert.equal(holding.schemaVersion, 'sunrise-gate/1');
    assert.equal(holding.gateID, 'dir-1');
    assert.equal(holding.providerName, 'Docket');
    assert.equal(holding.state, 'holding');
    assert.equal(holding.summary, 'Commit today first.');
    assert.equal(holding.actionTitle, 'Open Docket');
    assert.equal(holding.actionURL, 'https://docket.example');

    const open = translateDirectiveToSunriseGate({
      schemaVersion: 'directive/1',
      directiveId: 'dir-2',
      reason: 'Ready.',
      plan: [{ title: 'Ship plugin' }, { title: '' }],
      gates: [{ kind: 'day_start', state: 'open' }],
    });
    assert.equal(open.state, 'open');
    assert.deepEqual(open.items, [{ title: 'Ship plugin' }]);

    assert.throws(
      () => translateDirectiveToSunriseGate({ schemaVersion: 'directive/9', directiveId: 'bad' }),
      /Unsupported Docket directive schemaVersion/,
    );
  });

  it('reads docket://hub/directive over MCP JSON and SSE responses with session IDs', async () => {
    const seen = [];
    const server = await startMockMcpServer((req, res, body) => {
      seen.push({
        method: body.method,
        auth: req.headers.authorization,
        session: req.headers['mcp-session-id'],
        params: body.params,
      });
      if (body.method === 'initialize') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'mcp-session-id': 'sess-42',
        });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
        return;
      }
      if (body.method === 'resources/read') {
        const directive = {
          schemaVersion: 'directive/1',
          directiveId: 'dir-sse',
          reason: 'One block left.',
          plan: [{ title: 'Review PR' }],
          gates: [{ kind: 'day_start', state: 'open' }],
        };
        const payload = JSON.stringify({
          jsonrpc: '2.0',
          id: body.id,
          result: { contents: [{ text: JSON.stringify(directive) }] },
        });
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.end(`event: message\ndata: ${payload}\n\n`);
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const result = await runPlugin({
        env: {
          CURFEW_SUNRISE_ACTION: 'check',
          DOCKET_ACCESS_TOKEN: 'tok-abc',
          DOCKET_MCP_URL: server.url,
          DOCKET_WEB_URL: 'https://app.clearthedocket.com',
        },
      });
      assert.equal(result.gateID, 'dir-sse');
      assert.equal(result.state, 'open');
      assert.deepEqual(result.items, [{ title: 'Review PR' }]);
      assert.equal(seen[0].auth, 'Bearer tok-abc');
      assert.equal(seen[1].session, 'sess-42');
      assert.equal(seen[1].params.uri, 'docket://hub/directive');
    } finally {
      await server.close();
    }
  });

  it('forwards sunrise-gate-ack/1 stdin to acknowledge_directive', async () => {
    let ackArgs = null;
    const server = await startMockMcpServer((_req, res, body) => {
      if (body.method === 'initialize') {
        res.writeHead(200, {
          'content-type': 'application/json',
          'mcp-session-id': 'sess-ack',
        });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: {} }));
        return;
      }
      if (body.method === 'tools/call') {
        ackArgs = body.params;
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ jsonrpc: '2.0', id: body.id, result: { isError: false } }));
        return;
      }
      res.writeHead(404);
      res.end();
    });

    try {
      const result = await runPlugin({
        env: {
          CURFEW_SUNRISE_ACTION: 'acknowledge',
          DOCKET_ACCESS_TOKEN: 'tok-xyz',
          DOCKET_MCP_URL: server.url,
        },
        stdinText: JSON.stringify({
          schemaVersion: 'sunrise-gate-ack/1',
          gateID: 'dir-9',
          completedAt: '2027-01-02T16:00:00Z',
          note: 'Done.',
        }),
      });
      assert.equal(result, null);
      assert.equal(ackArgs.name, 'acknowledge_directive');
      assert.equal(ackArgs.arguments.directiveId, 'dir-9');
      assert.equal(ackArgs.arguments.enforced, true);
      assert.equal(ackArgs.arguments.note, 'Done.');
    } finally {
      await server.close();
    }
  });

  it('fails cleanly when no access token is configured or MCP fails', async () => {
    await assert.rejects(
      () => runPlugin({ env: { CURFEW_SUNRISE_ACTION: 'check' } }),
      /DOCKET_ACCESS_TOKEN or DOCKET_TOKEN_FILE/,
    );

    const failingServer = await startMockMcpServer((_req, res) => {
      res.writeHead(500);
      res.end('boom');
    });
    try {
      await assert.rejects(
        () =>
          runPlugin({
            env: {
              CURFEW_SUNRISE_ACTION: 'check',
              DOCKET_ACCESS_TOKEN: 'tok-err',
              DOCKET_MCP_URL: failingServer.url,
            },
          }),
        /HTTP 500/,
      );
    } finally {
      await failingServer.close();
    }
  });
});
