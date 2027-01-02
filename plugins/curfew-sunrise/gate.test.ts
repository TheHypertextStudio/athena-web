import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, it } from 'node:test';

import { runPlugin, translateDirectiveToSunriseGate } from './gate.ts';
import { inspectInstallStatus, installPlugin, uninstallPlugin } from './install.ts';
import {
  CREDENTIALS_SCHEMA_VERSION,
  defaultCredentialsPath,
  isRecord,
  loginDocket,
  logoutDocket,
  writeSecureJson,
} from './oauth.ts';

interface StartedServer {
  readonly url: string;
  readonly close: () => Promise<void>;
}

interface RecordedMcpRequest {
  readonly method: string;
  readonly auth: string | undefined;
  readonly session: string | string[] | undefined;
  readonly params: Record<string, unknown>;
}

type RequestHandler = (req: IncomingMessage, res: ServerResponse) => void;
type McpBodyHandler = (
  req: IncomingMessage,
  res: ServerResponse,
  body: Record<string, unknown>,
) => void;

function startServer(handler: RequestHandler): Promise<StartedServer> {
  const server = createServer(handler);
  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      server.off('error', reject);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        reject(new Error('Failed to bind test server port.'));
        return;
      }
      resolve({
        url: `http://127.0.0.1:${address.port}`,
        close: () =>
          new Promise<void>((closeResolve) => {
            server.close(() => {
              closeResolve();
            });
          }),
      });
    });
  });
}

async function startMockMcpServer(handler: McpBodyHandler): Promise<StartedServer> {
  const server = await startServer((req, res) => {
    readRequestBody(req, (raw) => {
      const parsed: unknown = raw === '' ? {} : JSON.parse(raw);
      handler(req, res, isRecord(parsed) ? parsed : {});
    });
  });
  return { url: `${server.url}/mcp`, close: server.close };
}

function readRequestBody(req: IncomingMessage, onEnd: (body: string) => void): void {
  let raw = '';
  req.setEncoding('utf8');
  req.on('data', (chunk: string) => {
    raw += chunk;
  });
  req.on('end', () => {
    onEnd(raw);
  });
}

async function withTempDir(fn: (dir: string) => Promise<void>): Promise<void> {
  const dir = await mkdtemp(join(tmpdir(), 'docket-sunrise-test-'));
  try {
    await fn(dir);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

function sendJson(
  res: ServerResponse,
  status: number,
  body: unknown,
  headers: Record<string, string> = {},
): void {
  res.writeHead(status, { 'content-type': 'application/json', ...headers });
  res.end(JSON.stringify(body));
}

function extractAckArgs(record: RecordedMcpRequest | undefined): Record<string, unknown> {
  assert.ok(record !== undefined);
  const args = record.params['arguments'];
  assert.ok(isRecord(args));
  return args;
}

void describe('curfew-sunrise Docket plugin', () => {
  void it('translates directive/1 holding and open payloads into sunrise-gate/1', () => {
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

  void it('reads docket://hub/directive over SSE and caches posture for acknowledge', async () => {
    await withTempDir(async (configDir) => {
      const seen: RecordedMcpRequest[] = [];
      let ackCalls = 0;
      const server = await startMockMcpServer((req, res, body) => {
        const method = typeof body['method'] === 'string' ? body['method'] : '';
        const params = isRecord(body['params']) ? body['params'] : {};
        seen.push({
          method,
          auth: req.headers.authorization,
          session: req.headers['mcp-session-id'],
          params,
        });
        if (method === 'initialize') {
          sendJson(
            res,
            200,
            { jsonrpc: '2.0', id: body['id'], result: {} },
            { 'mcp-session-id': 'sess-42' },
          );
          return;
        }
        if (method === 'resources/read') {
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
            id: body['id'],
            result: { contents: [{ text: JSON.stringify(directive) }] },
          });
          res.writeHead(200, { 'content-type': 'text/event-stream' });
          res.end(`event: message\ndata: ${payload}\n\n`);
          return;
        }
        if (method === 'tools/call') {
          ackCalls += 1;
          const args = isRecord(params['arguments']) ? params['arguments'] : {};
          const result =
            args['directiveId'] === 'dir-stale'
              ? { isError: true, content: [{ type: 'text', text: 'not_found' }] }
              : { isError: false };
          sendJson(res, 200, { jsonrpc: '2.0', id: body['id'], result });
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
        assert.ok(result !== null);
        assert.equal(result.gateID, 'dir-sse');
        assert.equal(result.state, 'open');
        assert.deepEqual(result.items, [{ title: 'Review PR' }]);
        assert.equal(seen[0]?.auth, 'Bearer tok-abc');
        assert.equal(seen[1]?.session, 'sess-42');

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
        const cachedArgs = extractAckArgs(seen.find((entry) => entry.method === 'tools/call'));
        assert.equal(cachedArgs['directiveId'], 'dir-sse');
        assert.equal(cachedArgs['appliedPosture'], 'behind');
        assert.equal(cachedArgs['enforced'], true);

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
        const retriedArgs = extractAckArgs(toolCalls[2]);
        assert.equal(retriedArgs['directiveId'], 'dir-latest');
        assert.equal(retriedArgs['appliedPosture'], 'on_track');
      } finally {
        await server.close();
      }
    });
  });

  void it('runs OAuth PKCE discovery, registration, callback, refresh, and logout', async () => {
    await withTempDir(async (configDir) => {
      let registeredRedirect = '';
      let tokenCalls = 0;
      let revokedToken = '';
      let oauthUrl = '';

      const oauthServer = await startServer((req, res) => {
        const reqUrl = new URL(req.url ?? '/', oauthUrl);
        if (reqUrl.pathname === '/.well-known/oauth-protected-resource/mcp') {
          sendJson(res, 200, {
            resource: `${oauthUrl}/mcp`,
            authorization_servers: [`${oauthUrl}/api/auth`],
          });
          return;
        }
        if (reqUrl.pathname === '/api/auth/.well-known/oauth-authorization-server') {
          sendJson(res, 200, {
            issuer: `${oauthUrl}/api/auth`,
            authorization_endpoint: `${oauthUrl}/api/auth/oauth2/authorize`,
            token_endpoint: `${oauthUrl}/api/auth/oauth2/token`,
            registration_endpoint: `${oauthUrl}/api/auth/oauth2/register`,
            revocation_endpoint: `${oauthUrl}/api/auth/oauth2/revoke`,
          });
          return;
        }
        if (reqUrl.pathname === '/api/auth/oauth2/register' && req.method === 'POST') {
          readRequestBody(req, (raw) => {
            const parsed: unknown = JSON.parse(raw);
            assert.ok(isRecord(parsed));
            const uris = parsed['redirect_uris'];
            assert.ok(Array.isArray(uris) && typeof uris[0] === 'string');
            registeredRedirect = uris[0];
            assert.match(registeredRedirect, /^http:\/\/127\.0\.0\.1:\d+\/callback$/);
            sendJson(res, 201, { client_id: 'client-123' });
          });
          return;
        }
        if (reqUrl.pathname === '/api/auth/oauth2/token' && req.method === 'POST') {
          readRequestBody(req, (raw) => {
            tokenCalls += 1;
            const form = new URLSearchParams(raw);
            if (form.get('grant_type') === 'authorization_code') {
              assert.equal(form.get('code'), 'code-xyz');
              assert.equal(form.get('redirect_uri'), registeredRedirect);
              assert.ok(form.get('code_verifier') !== null);
              sendJson(res, 200, {
                access_token: 'access-1',
                refresh_token: 'refresh-1',
                expires_in: 900,
              });
              return;
            }
            if (form.get('grant_type') === 'refresh_token') {
              assert.equal(form.get('refresh_token'), 'refresh-1');
              sendJson(res, 200, {
                access_token: 'access-2',
                refresh_token: 'refresh-2',
                expires_in: 900,
              });
              return;
            }
            res.writeHead(400);
            res.end();
          });
          return;
        }
        if (reqUrl.pathname === '/api/auth/oauth2/revoke' && req.method === 'POST') {
          readRequestBody(req, (raw) => {
            revokedToken = new URLSearchParams(raw).get('token') ?? '';
            res.writeHead(200);
            res.end();
          });
          return;
        }
        if (reqUrl.pathname === '/mcp' && req.method === 'POST') {
          readRequestBody(req, (raw) => {
            if (req.headers.authorization !== 'Bearer access-2') {
              sendJson(res, 401, { error: 'unauthorized' });
              return;
            }
            const parsed: unknown = JSON.parse(raw);
            assert.ok(isRecord(parsed));
            if (parsed['method'] === 'initialize') {
              sendJson(
                res,
                200,
                { jsonrpc: '2.0', id: parsed['id'], result: {} },
                { 'mcp-session-id': 'sess-auth' },
              );
              return;
            }
            sendJson(res, 200, {
              jsonrpc: '2.0',
              id: parsed['id'],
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
            });
          });
          return;
        }
        res.writeHead(404);
        res.end();
      });
      oauthUrl = oauthServer.url;

      try {
        const env: NodeJS.ProcessEnv = {
          DOCKET_SUNRISE_CONFIG_DIR: configDir,
          DOCKET_MCP_URL: `${oauthUrl}/mcp`,
        };
        const loginResult = await loginDocket({
          mcpUrl: `${oauthUrl}/mcp`,
          env,
          openBrowser: async (authUrlString) => {
            const authUrl = new URL(authUrlString);
            const redirectUri = authUrl.searchParams.get('redirect_uri');
            const state = authUrl.searchParams.get('state');
            assert.ok(redirectUri !== null && state !== null);
            const redirect = new URL(redirectUri);
            redirect.searchParams.set('code', 'code-xyz');
            redirect.searchParams.set('state', state);
            const callbackRes = await fetch(redirect);
            assert.equal(callbackRes.status, 200);
          },
        });
        assert.equal(loginResult.credentialsPath, defaultCredentialsPath(env));
        const mode = (await stat(loginResult.credentialsPath)).mode & 0o777;
        assert.equal(mode, 0o600);

        const storedBefore = JSON.parse(
          await readFile(loginResult.credentialsPath, 'utf8'),
        ) as unknown;
        assert.ok(isRecord(storedBefore));
        assert.equal(storedBefore['schemaVersion'], CREDENTIALS_SCHEMA_VERSION);
        assert.equal(storedBefore['accessToken'], 'access-1');

        const gate = await runPlugin({ env: { ...env, CURFEW_SUNRISE_ACTION: 'check' } });
        assert.ok(gate !== null);
        assert.equal(gate.gateID, 'dir-auth');
        assert.equal(gate.state, 'open');
        assert.equal(tokenCalls, 2);

        const storedAfter = JSON.parse(
          await readFile(loginResult.credentialsPath, 'utf8'),
        ) as unknown;
        assert.ok(isRecord(storedAfter));
        assert.equal(storedAfter['accessToken'], 'access-2');
        assert.equal(storedAfter['refreshToken'], 'refresh-2');

        await logoutDocket({ env });
        assert.equal(revokedToken, 'refresh-2');
      } finally {
        await oauthServer.close();
      }
    });
  });

  void it('installs TypeScript files, removes legacy .mjs files, inspects, and uninstalls', async () => {
    await withTempDir(async (targetRoot) => {
      const pluginsDir = join(targetRoot, 'Plugins');
      const legacyDir = join(pluginsDir, 'docket-sunrise');
      const sourceDir = join(process.cwd(), 'plugins', 'curfew-sunrise');
      await installPlugin({
        sourceDir,
        targets: [pluginsDir],
        nodeCommand: '/opt/homebrew/bin/node',
      });
      await writeFile(join(legacyDir, 'gate.mjs'), '// legacy\n', 'utf8');

      const { installed } = await installPlugin({
        sourceDir,
        targets: [pluginsDir],
        nodeCommand: '/opt/homebrew/bin/node',
      });
      assert.deepEqual(installed, [legacyDir]);
      assert.equal(existsSync(join(legacyDir, 'gate.mjs')), false);
      assert.equal(existsSync(join(legacyDir, 'gate.ts')), true);

      const manifest = JSON.parse(
        await readFile(join(legacyDir, 'plugin.json'), 'utf8'),
      ) as unknown;
      assert.ok(isRecord(manifest));
      assert.equal(manifest['schemaVersion'], 'sunrise-gate-plugin/1');
      assert.equal(manifest['id'], 'docket-sunrise');
      assert.equal(manifest['command'], '/opt/homebrew/bin/node');
      assert.deepEqual(manifest['arguments'], ['./gate.ts']);

      const statusBefore = await inspectInstallStatus({ targets: [pluginsDir] });
      assert.equal(statusBefore[0]?.installed, true);

      await uninstallPlugin({ targets: [pluginsDir] });
      const statusAfter = await inspectInstallStatus({ targets: [pluginsDir] });
      assert.equal(statusAfter[0]?.installed, false);
    });
  });

  void it('fails with a login hint when unauthenticated and surfaces HTTP errors', async () => {
    await withTempDir(async (configDir) => {
      await assert.rejects(
        () =>
          runPlugin({
            env: { CURFEW_SUNRISE_ACTION: 'check', DOCKET_SUNRISE_CONFIG_DIR: configDir },
          }),
        /node gate\.ts login/,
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
