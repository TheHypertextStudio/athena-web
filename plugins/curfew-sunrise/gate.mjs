#!/usr/bin/env node
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  installPlugin,
  inspectInstallStatus,
  resolveInstallTargets,
  uninstallPlugin,
} from './install.mjs';
import {
  DEFAULT_MCP_URL,
  DEFAULT_WEB_URL,
  defaultCredentialsPath,
  defaultStatePath,
  loginDocket,
  logoutDocket,
  readJsonIfPresent,
  resolveAccessTokenSession,
  writeSecureJson,
} from './oauth.mjs';

const MCP_PROTOCOL_VERSION = '2025-11-25';
const MAX_ITEMS = 20;
const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));

class McpHttpError extends Error {
  constructor(status) {
    super(`Docket MCP request failed with HTTP ${status}.`);
    this.name = 'McpHttpError';
    this.status = status;
  }
}

function parseMcpBody(rawText, contentType) {
  if (contentType.includes('text/event-stream')) {
    const dataLines = rawText
      .split(/\r?\n/)
      .filter((line) => line.startsWith('data:'))
      .map((line) => line.slice(5).trim())
      .filter(Boolean);
    if (dataLines.length === 0) {
      throw new Error('MCP event stream contained no JSON-RPC payload.');
    }
    return JSON.parse(dataLines[dataLines.length - 1]);
  }
  return JSON.parse(rawText);
}

function extractResourceJson(result) {
  const contents = result?.contents;
  if (!Array.isArray(contents) || contents.length === 0) {
    throw new Error('MCP resource response contained no contents.');
  }
  const text = contents[0]?.text;
  if (typeof text !== 'string') {
    throw new Error('MCP resource content did not include text JSON.');
  }
  return JSON.parse(text);
}

function toolResultText(result) {
  if (!Array.isArray(result?.content)) {
    return '';
  }
  return result.content
    .map((entry) => (typeof entry?.text === 'string' ? entry.text : ''))
    .filter(Boolean)
    .join('\n');
}

export async function callDocketMcp({
  mcpUrl = DEFAULT_MCP_URL,
  accessToken,
  method,
  params = {},
  sessionId,
  fetchImpl = fetch,
}) {
  const headers = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${accessToken}`,
  };
  if (sessionId) {
    headers['mcp-session-id'] = sessionId;
  }
  const response = await fetchImpl(mcpUrl, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method,
      params,
    }),
  });
  if (!response.ok) {
    throw new McpHttpError(response.status);
  }
  const contentType = response.headers.get('content-type') ?? '';
  const body = parseMcpBody(await response.text(), contentType);
  if (body?.error) {
    throw new Error(body.error.message || 'Docket MCP returned a JSON-RPC error.');
  }
  return {
    result: body?.result,
    sessionId: response.headers.get('mcp-session-id') ?? sessionId,
  };
}

export function translateDirectiveToSunriseGate(directive, { webUrl = DEFAULT_WEB_URL } = {}) {
  if (!directive || directive.schemaVersion !== 'directive/1') {
    throw new Error('Unsupported Docket directive schemaVersion.');
  }
  if (typeof directive.directiveId !== 'string' || !directive.directiveId.trim()) {
    throw new Error('Docket directive is missing directiveId.');
  }
  const gates = Array.isArray(directive.gates) ? directive.gates : [];
  const dayStart = gates.find((gate) => gate?.kind === 'day_start');
  const state = dayStart?.state === 'open' ? 'open' : 'holding';
  const plan = Array.isArray(directive.plan) ? directive.plan : [];
  const items = plan
    .slice(0, MAX_ITEMS)
    .map((entry) => (typeof entry?.title === 'string' ? entry.title.trim() : ''))
    .filter(Boolean)
    .map((title) => ({ title: title.slice(0, 200) }));
  const summary = typeof directive.reason === 'string' ? directive.reason.trim().slice(0, 500) : '';

  return {
    schemaVersion: 'sunrise-gate/1',
    gateID: directive.directiveId.trim().slice(0, 128),
    providerName: 'Docket',
    state,
    summary,
    items,
    actionTitle: 'Open Docket',
    actionURL: webUrl,
  };
}

async function openMcpSession({ mcpUrl, accessToken, fetchImpl }) {
  const init = await callDocketMcp({
    mcpUrl,
    accessToken,
    method: 'initialize',
    params: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'docket-sunrise-plugin', version: '1.0.0' },
    },
    fetchImpl,
  });
  return init.sessionId;
}

async function readCurrentDirective({ mcpUrl, accessToken, sessionId, fetchImpl }) {
  const read = await callDocketMcp({
    mcpUrl,
    accessToken,
    sessionId,
    method: 'resources/read',
    params: { uri: 'docket://hub/directive' },
    fetchImpl,
  });
  return extractResourceJson(read.result);
}

async function sendAcknowledge({
  mcpUrl,
  accessToken,
  sessionId,
  directiveId,
  appliedPosture,
  note,
  fetchImpl,
}) {
  return callDocketMcp({
    mcpUrl,
    accessToken,
    sessionId,
    method: 'tools/call',
    params: {
      name: 'acknowledge_directive',
      arguments: {
        directiveId,
        appliedPosture,
        enforced: true,
        note,
      },
    },
    fetchImpl,
  });
}

async function executeAction({
  action,
  mcpUrl,
  webUrl,
  env,
  stdinText,
  accessToken,
  fetchImpl,
  now,
}) {
  const sessionId = await openMcpSession({ mcpUrl, accessToken, fetchImpl });

  if (action === 'acknowledge') {
    const ack = JSON.parse(stdinText);
    if (!ack || ack.schemaVersion !== 'sunrise-gate-ack/1' || typeof ack.gateID !== 'string') {
      throw new Error('Invalid sunrise-gate-ack/1 payload.');
    }
    const note =
      typeof ack.note === 'string' && ack.note.trim() ? ack.note.trim() : 'Sunrise gate completed.';
    const statePath = defaultStatePath(env);
    const cached = await readJsonIfPresent(statePath).catch(() => null);
    let directiveId = ack.gateID;
    let appliedPosture =
      cached?.directiveId === ack.gateID && typeof cached?.posture === 'string'
        ? cached.posture
        : null;

    if (!appliedPosture) {
      const current = await readCurrentDirective({ mcpUrl, accessToken, sessionId, fetchImpl });
      directiveId = current.directiveId;
      appliedPosture = typeof current.posture === 'string' ? current.posture : 'on_track';
    }

    let call = await sendAcknowledge({
      mcpUrl,
      accessToken,
      sessionId,
      directiveId,
      appliedPosture,
      note,
      fetchImpl,
    });
    if (call.result?.isError === true) {
      const detail = toolResultText(call.result).toLowerCase();
      if (detail.includes('not_found')) {
        const refreshedDirective = await readCurrentDirective({
          mcpUrl,
          accessToken,
          sessionId,
          fetchImpl,
        });
        const refreshedPosture =
          typeof refreshedDirective.posture === 'string' ? refreshedDirective.posture : 'on_track';
        call = await sendAcknowledge({
          mcpUrl,
          accessToken,
          sessionId,
          directiveId: refreshedDirective.directiveId,
          appliedPosture: refreshedPosture,
          note,
          fetchImpl,
        });
      }
    }
    if (call.result?.isError === true) {
      throw new Error('Docket rejected acknowledge_directive.');
    }
    return null;
  }

  const directive = await readCurrentDirective({ mcpUrl, accessToken, sessionId, fetchImpl });
  const posture = typeof directive.posture === 'string' ? directive.posture : null;
  if (posture && typeof directive.directiveId === 'string') {
    await writeSecureJson(defaultStatePath(env), {
      directiveId: directive.directiveId,
      posture,
      observedAt: new Date(now()).toISOString(),
    }).catch(() => {});
  }
  return translateDirectiveToSunriseGate(directive, { webUrl });
}

export async function runPlugin({
  env = process.env,
  stdinText = '',
  fetchImpl = fetch,
  now = () => Date.now(),
} = {}) {
  const action = (env.CURFEW_SUNRISE_ACTION || 'check').trim();
  const mcpUrl = (env.DOCKET_MCP_URL || DEFAULT_MCP_URL).trim();
  const webUrl = (env.DOCKET_WEB_URL || DEFAULT_WEB_URL).trim();
  const tokenSession = await resolveAccessTokenSession({ env, mcpUrl, fetchImpl, now });

  try {
    return await executeAction({
      action,
      mcpUrl,
      webUrl,
      env,
      stdinText,
      accessToken: tokenSession.accessToken,
      fetchImpl,
      now,
    });
  } catch (error) {
    if (error instanceof McpHttpError && error.status === 401 && tokenSession.refresh) {
      const refreshedToken = await tokenSession.refresh();
      return executeAction({
        action,
        mcpUrl,
        webUrl,
        env,
        stdinText,
        accessToken: refreshedToken,
        fetchImpl,
        now,
      });
    }
    throw error;
  }
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function parseTargetFlags(args) {
  let targetDir = null;
  let devOnly = false;
  let prodOnly = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--dev-only') {
      devOnly = true;
    } else if (arg === '--prod-only') {
      prodOnly = true;
    } else if (arg === '--target' && args[index + 1]) {
      targetDir = args[index + 1];
      index += 1;
    }
  }
  return { targetDir, devOnly, prodOnly };
}

function printHelp() {
  process.stdout.write(`Docket Sunrise plugin for Curfew

Usage:
  node gate.mjs install [--dev-only | --prod-only | --target <dir>]
  node gate.mjs uninstall [--dev-only | --prod-only | --target <dir>]
  node gate.mjs login
  node gate.mjs logout
  node gate.mjs status
  node gate.mjs check

When called with no arguments, gate.mjs runs in Curfew plugin mode using CURFEW_SUNRISE_ACTION.
`);
}

async function runCli(args) {
  const [command, ...rest] = args;
  const mcpUrl = (process.env.DOCKET_MCP_URL || DEFAULT_MCP_URL).trim();

  if (command === 'help' || command === '--help' || command === '-h') {
    printHelp();
    return;
  }

  if (command === 'install') {
    const targets = resolveInstallTargets(parseTargetFlags(rest));
    const { installed, nodeCommand } = await installPlugin({ sourceDir: SOURCE_DIR, targets });
    process.stdout.write(`Installed Docket Sunrise plugin using ${nodeCommand}:\n`);
    for (const destination of installed) {
      process.stdout.write(`  - ${destination}\n`);
    }
    return;
  }

  if (command === 'uninstall') {
    const targets = resolveInstallTargets(parseTargetFlags(rest));
    const { removed } = await uninstallPlugin({ targets });
    if (removed.length === 0) {
      process.stdout.write('Docket Sunrise plugin is not installed.\n');
      return;
    }
    process.stdout.write('Removed Docket Sunrise plugin:\n');
    for (const destination of removed) {
      process.stdout.write(`  - ${destination}\n`);
    }
    return;
  }

  if (command === 'login') {
    const result = await loginDocket({
      mcpUrl,
      env: process.env,
      onAuthUrl: (url) => {
        process.stdout.write(`Opening your browser to sign in to Docket:\n${url}\n`);
      },
    });
    process.stdout.write(`Signed in to Docket.\nCredentials saved to ${result.credentialsPath}\n`);
    process.stdout.write(`Access token expires at ${result.expiresAt}\n`);
    return;
  }

  if (command === 'logout') {
    const result = await logoutDocket({ env: process.env });
    process.stdout.write(`Removed local Docket credentials at ${result.credentialsPath}\n`);
    return;
  }

  if (command === 'status') {
    const targets = resolveInstallTargets(parseTargetFlags(rest));
    const installs = await inspectInstallStatus({ targets });
    process.stdout.write('Plugin installations:\n');
    for (const entry of installs) {
      const label = entry.installed ? `installed (${entry.command})` : 'not installed';
      process.stdout.write(`  - ${entry.destination}: ${label}\n`);
    }
    const credsPath = defaultCredentialsPath(process.env);
    const hasEnvToken = Boolean(process.env.DOCKET_ACCESS_TOKEN?.trim());
    const hasTokenFile = Boolean(process.env.DOCKET_TOKEN_FILE?.trim());
    const stored = await readJsonIfPresent(credsPath).catch(() => null);
    if (hasEnvToken) {
      process.stdout.write('Credentials: DOCKET_ACCESS_TOKEN environment variable\n');
    } else if (hasTokenFile) {
      process.stdout.write(`Credentials: DOCKET_TOKEN_FILE (${process.env.DOCKET_TOKEN_FILE})\n`);
    } else if (stored?.schemaVersion === 'docket-sunrise-credentials/1') {
      process.stdout.write(
        `Credentials: signed in at ${credsPath} (expires ${stored.expiresAt || 'unknown'})\n`,
      );
    } else {
      process.stdout.write(
        'Credentials: not signed in (run "node gate.mjs login" to connect Docket)\n',
      );
      return;
    }
    try {
      const gate = await runPlugin({ env: { ...process.env, CURFEW_SUNRISE_ACTION: 'check' } });
      process.stdout.write(`Gate state: ${gate.state}\n`);
      if (gate.summary) {
        process.stdout.write(`Summary: ${gate.summary}\n`);
      }
      process.stdout.write(`Items: ${gate.items.length}\n`);
    } catch (error) {
      process.stdout.write(
        `Gate check failed: ${error instanceof Error ? error.message : String(error)}\n`,
      );
      process.exitCode = 1;
    }
    return;
  }

  if (command === 'check') {
    const output = await runPlugin({ env: { ...process.env, CURFEW_SUNRISE_ACTION: 'check' } });
    process.stdout.write(`${JSON.stringify(output, null, 2)}\n`);
    return;
  }

  throw new Error(`Unknown command "${command}". Run "node gate.mjs help" for usage.`);
}

async function main() {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    try {
      await runCli(args);
    } catch (error) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }

  const action = (process.env.CURFEW_SUNRISE_ACTION || 'check').trim();
  const stdinText = action === 'acknowledge' ? await readStdin() : '';
  try {
    const output = await runPlugin({ env: process.env, stdinText });
    if (output !== null) {
      process.stdout.write(`${JSON.stringify(output)}\n`);
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    if (action === 'acknowledge') {
      // Acknowledgments run best-effort so a network or scope issue never blocks Sunrise.
      process.exitCode = 0;
      return;
    }
    process.exitCode = 1;
  }
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  await main();
}
