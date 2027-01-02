import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm, stat } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { runPlugin, translateDirectiveToSunriseGate } from './gate.mjs';
import { inspectInstallStatus, installPlugin, uninstallPlugin } from './install.mjs';
import {
  CREDENTIALS_SCHEMA_VERSION,
  defaultCredentialsPath,
  loginDocket,
  logoutDocket,
  writeSecureJson,
} from './oauth.mjs';

async function startServer(handler) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  return {
    url: `http://127.0.0.1:${address.port}`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

async function startMockMcpServer(handler) {
  const server = await startServer((req, res) => {
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => {
      raw += chunk;
    });
    req.on('end', () => {
      const body = raw ? JSON.parse(raw) : null;
      handler(req, res, body);
    });
  });
  return { url: `${server.url}/mcp`, close: server.close };
}

async function withTempDir(fn) {
  const dir = await mkdtemp(join(tmpdir(), 'docket-sunrise-test-'));
  try {
    return await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

describe('curfew-sunrise Docket plugin', () => {
  it('translates directive/1 holding and open payloads into sunrise-gate/1', () => {
    const holding = translateDirectiveToSunriseGate(
      {
        schemaVersion: 'directive/1',
        directiveId: 'dir-1',
        reason: 'Plan today before starting.',
        plan: [{ title: 'Finish review' }],
        gates: [{ kind: 'day_start', state: 'holding' }],
      },
      { webUrl: 'https://docket.example' },
    );
    assert.equal(holding.schemaVersion, 'sunrise-gate/1');
    assert.equal(holding.gateID, 'dir-1');
    assert.equal(holding.providerName, 'Docket');
    assert.equal(holding.state, 'holding');
    assert.equal(holding.summary, 'Plan today before starting.');
    assert.deepEqual(holding.items, [{ title: 'Finish review' }]);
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

  it('reads docket://hub/directive over SSE and caches posture for acknowledge', async () => {
    await withTempDir(async (configDir) => {
      const seen = [];
      let ackCalls = 0;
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
            directiveId: ackCalls === 0 ? 'dir-sse' : 'dir-latest',
            posture: ackCalls === 0 ? 'behind' : 'on_track',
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
        if (body.method === 'tools/call') {
          ackCalls += 1;
          if (body.params.arguments.directiveId === 'dir-stale') {
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: body.id,
                result: { isError: true, content: [{ type: 'text', text: 'not_found' }] },
              }),
            );
            return;
          }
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
            CURFEW_SUNRISE_ACTION: 'check',
            DOCKET_ACCESS_TOKEN: 'tok-abc',
            DOCKET_MCP_URL: server.url,
            DOCKET_WEB_URL: 'https://app.clearthedocket.com',
            DOCKET_SUNRISE_CONFIG_DIR: configDir,
          },
        });
        assert.equal(result.gateID, 'dir-sse');
        assert.equal(result.state, 'open');
        assert.deepEqual(result.items, [{ title: 'Review PR' }]);
        assert.equal(seen[0].auth, 'Bearer tok-abc');
        assert.equal(seen[1].session, 'sess-42');

        await runPlugin({
          env: {
            CURFEW_SUNRISE_ACTION: 'acknowledge',
            DOCKET_ACCESS_TOKEN: 'tok-abc',
            DOCKET_MCP_URL: server.url,
            DOCKET_SUNRISE_CONFIG_DIR: configDir,
          },
          stdinText: JSON.stringify({
            schemaVersion: 'sunrise-gate-ack/1',
            gateID: 'dir-sse',
            completedAt: '2027-01-02T16:00:00Z',
            note: 'Done.',
          }),
        });
        const cachedAck = seen.find((entry) => entry.method === 'tools/call');
        assert.equal(cachedAck.params.arguments.directiveId, 'dir-sse');
        assert.equal(cachedAck.params.arguments.appliedPosture, 'behind');
        assert.equal(cachedAck.params.arguments.enforced, true);

        await writeSecureJson(join(configDir, 'state.json'), {
          directiveId: 'dir-stale',
          posture: 'behind',
        });
        await runPlugin({
          env: {
            CURFEW_SUNRISE_ACTION: 'acknowledge',
            DOCKET_ACCESS_TOKEN: 'tok-abc',
            DOCKET_MCP_URL: server.url,
            DOCKET_SUNRISE_CONFIG_DIR: configDir,
          },
          stdinText: JSON.stringify({
            schemaVersion: 'sunrise-gate-ack/1',
            gateID: 'dir-stale',
            completedAt: '2027-01-02T16:01:00Z',
          }),
        });
        const toolCalls = seen.filter((entry) => entry.method === 'tools/call');
        assert.equal(toolCalls.length, 3);
        assert.equal(toolCalls[2].params.arguments.directiveId, 'dir-latest');
        assert.equal(toolCalls[2].params.arguments.appliedPosture, 'on_track');
      } finally {
        await server.close();
      }
    });
  });

  it('runs OAuth PKCE discovery, registration, callback, refresh, and logout', async () => {
    await withTempDir(async (configDir) => {
      let registeredRedirect = null;
      let tokenCalls = 0;
      let revokedToken = null;
      let oauthUrl = '';

      const oauthServer = await startServer((req, res) => {
        const reqUrl = new URL(req.url || '/', oauthUrl);
        if (reqUrl.pathname === '/.well-known/oauth-protected-resource/mcp') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              resource: `${oauthUrl}/mcp`,
              authorization_servers: [`${oauthUrl}/api/auth`],
            }),
          );
          return;
        }
        if (reqUrl.pathname === '/api/auth/.well-known/oauth-authorization-server') {
          res.writeHead(200, { 'content-type': 'application/json' });
          res.end(
            JSON.stringify({
              issuer: `${oauthUrl}/api/auth`,
              authorization_endpoint: `${oauthUrl}/api/auth/oauth2/authorize`,
              token_endpoint: `${oauthUrl}/api/auth/oauth2/token`,
              registration_endpoint: `${oauthUrl}/api/auth/oauth2/register`,
              revocation_endpoint: `${oauthUrl}/api/auth/oauth2/revoke`,
            }),
          );
          return;
        }
        if (reqUrl.pathname === '/api/auth/oauth2/register' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            const parsed = JSON.parse(body);
            registeredRedirect = parsed.redirect_uris[0];
            assert.match(registeredRedirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
            res.writeHead(201, { 'content-type': 'application/json' });
            res.end(JSON.stringify({ client_id: 'client-123' }));
          });
          return;
        }
        if (reqUrl.pathname === '/api/auth/oauth2/token' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            tokenCalls += 1;
            const form = new URLSearchParams(body);
            if (form.get('grant_type') === 'authorization_code') {
              assert.equal(form.get('code'), 'code-xyz');
              assert.equal(form.get('redirect_uri'), registeredRedirect);
              assert.ok(form.get('code_verifier'));
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(
                JSON.stringify({
                  access_token: 'access-1',
                  refresh_token: 'refresh-1',
                  expires_in: 900,
                }),
              );
              return;
            }
            if (form.get('grant_type') === 'refresh_token') {
              assert.equal(form.get('refresh_token'), 'refresh-1');
              res.writeHead(200, { 'content-type': 'application/json' });
              res.end(
                JSON.stringify({
                  access_token: 'access-2',
                  refresh_token: 'refresh-2',
                  expires_in: 900,
                }),
              );
              return;
            }
            res.writeHead(400);
            res.end();
          });
          return;
        }
        if (reqUrl.pathname === '/api/auth/oauth2/revoke' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            revokedToken = new URLSearchParams(body).get('token');
            res.writeHead(200);
            res.end();
          });
          return;
        }
        if (reqUrl.pathname === '/mcp' && req.method === 'POST') {
          let body = '';
          req.on('data', (chunk) => {
            body += chunk;
          });
          req.on('end', () => {
            if (req.headers.authorization !== 'Bearer access-2') {
              res.writeHead(401, { 'content-type': 'application/json' });
              res.end(JSON.stringify({ error: 'unauthorized' }));
              return;
            }
            const parsed = JSON.parse(body);
            if (parsed.method === 'initialize') {
              res.writeHead(200, {
                'content-type': 'application/json',
                'mcp-session-id': 'sess-auth',
              });
              res.end(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, result: {} }));
              return;
            }
            res.writeHead(200, { 'content-type': 'application/json' });
            res.end(
              JSON.stringify({
                jsonrpc: '2.0',
                id: parsed.id,
                result: {
                  contents: [
                    {
                      text: JSON.stringify({
                        schemaVersion: 'directive/1',
                        directiveId: 'dir-auth',
                        posture: 'on_track',
                        reason: 'Ready.',
                        plan: [],
                        gates: [{ kind: 'day_start', state: 'open' }],
                      }),
                    },
                  ],
                },
              }),
            );
          });
          return;
        }
        res.writeHead(404);
        res.end();
      });
      oauthUrl = oauthServer.url;

      try {
        const env = { DOCKET_SUNRISE_CONFIG_DIR: configDir, DOCKET_MCP_URL: `${oauthUrl}/mcp` };
        const loginResult = await loginDocket({
          mcpUrl: `${oauthUrl}/mcp`,
          env,
          openBrowser: async (authUrlString) => {
            const authUrl = new URL(authUrlString);
            const redirect = new URL(authUrl.searchParams.get('redirect_uri'));
            redirect.searchParams.set('code', 'code-xyz');
            redirect.searchParams.set('state', authUrl.searchParams.get('state'));
            const callbackRes = await fetch(redirect);
            assert.equal(callbackRes.status, 200);
          },
        });
        assert.equal(loginResult.credentialsPath, defaultCredentialsPath(env));
        const mode = (await stat(loginResult.credentialsPath)).mode & 0o777;
        assert.equal(mode, 0o600);

        const storedBefore = JSON.parse(await readFile(loginResult.credentialsPath, 'utf8'));
        assert.equal(storedBefore.schemaVersion, CREDENTIALS_SCHEMA_VERSION);
        assert.equal(storedBefore.accessToken, 'access-1');

        const gate = await runPlugin({ env: { ...env, CURFEW_SUNRISE_ACTION: 'check' } });
        assert.equal(gate.gateID, 'dir-auth');
        assert.equal(gate.state, 'open');
        assert.equal(tokenCalls, 2);

        const storedAfter = JSON.parse(await readFile(loginResult.credentialsPath, 'utf8'));
        assert.equal(storedAfter.accessToken, 'access-2');
        assert.equal(storedAfter.refreshToken, 'refresh-2');

        await logoutDocket({ env });
        assert.equal(revokedToken, 'refresh-2');
      } finally {
        await oauthServer.close();
      }
    });
  });

  it('installs, inspects, and uninstalls the plugin manifest and scripts', async () => {
    await withTempDir(async (targetRoot) => {
      const pluginsDir = join(targetRoot, 'Plugins');
      const sourceDir = join(process.cwd(), 'plugins', 'curfew-sunrise');
      const { installed } = await installPlugin({
        sourceDir,
        targets: [pluginsDir],
        nodeCommand: '/opt/homebrew/bin/node',
      });
      assert.deepEqual(installed, [join(pluginsDir, 'docket-sunrise')]);

      const manifest = JSON.parse(
        await readFile(join(pluginsDir, 'docket-sunrise', 'plugin.json'), 'utf8'),
      );
      assert.equal(manifest.schemaVersion, 'sunrise-gate-plugin/1');
      assert.equal(manifest.id, 'docket-sunrise');
      assert.equal(manifest.command, '/opt/homebrew/bin/node');
      assert.deepEqual(manifest.arguments, ['./gate.mjs']);

      const statusBefore = await inspectInstallStatus({ targets: [pluginsDir] });
      assert.equal(statusBefore[0].installed, true);

      await uninstallPlugin({ targets: [pluginsDir] });
      const statusAfter = await inspectInstallStatus({ targets: [pluginsDir] });
      assert.equal(statusAfter[0].installed, false);
    });
  });

  it('fails with a login hint when unauthenticated and surfaces HTTP errors', async () => {
    await withTempDir(async (configDir) => {
      await assert.rejects(
        () =>
          runPlugin({
            env: { CURFEW_SUNRISE_ACTION: 'check', DOCKET_SUNRISE_CONFIG_DIR: configDir },
          }),
        /node gate\.mjs login/,
      );
    });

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
