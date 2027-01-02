import { readFile } from 'node:fs/promises';
import { pathToFileURL } from 'node:url';

const DEFAULT_MCP_URL = 'https://mcp.clearthedocket.com/mcp';
const DEFAULT_WEB_URL = 'https://app.clearthedocket.com';
const MCP_PROTOCOL_VERSION = '2025-11-25';
const MAX_ITEMS = 20;

async function resolveAccessToken(env) {
  const inline = typeof env.DOCKET_ACCESS_TOKEN === 'string' ? env.DOCKET_ACCESS_TOKEN.trim() : '';
  if (inline) {
    return inline;
  }
  const tokenFile = typeof env.DOCKET_TOKEN_FILE === 'string' ? env.DOCKET_TOKEN_FILE.trim() : '';
  if (tokenFile) {
    const content = (await readFile(tokenFile, 'utf8')).trim();
    if (content) {
      return content;
    }
  }
  throw new Error('Set DOCKET_ACCESS_TOKEN or DOCKET_TOKEN_FILE for the Docket Sunrise plugin.');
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
    throw new Error(`Docket MCP request failed with HTTP ${response.status}.`);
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

export async function runPlugin({ env = process.env, stdinText = '', fetchImpl = fetch } = {}) {
  const action = (env.CURFEW_SUNRISE_ACTION || 'check').trim();
  const mcpUrl = (env.DOCKET_MCP_URL || DEFAULT_MCP_URL).trim();
  const webUrl = (env.DOCKET_WEB_URL || DEFAULT_WEB_URL).trim();
  const accessToken = await resolveAccessToken(env);
  const sessionId = await openMcpSession({ mcpUrl, accessToken, fetchImpl });

  if (action === 'acknowledge') {
    const ack = JSON.parse(stdinText);
    if (!ack || ack.schemaVersion !== 'sunrise-gate-ack/1' || typeof ack.gateID !== 'string') {
      throw new Error('Invalid sunrise-gate-ack/1 payload.');
    }
    const call = await callDocketMcp({
      mcpUrl,
      accessToken,
      sessionId,
      method: 'tools/call',
      params: {
        name: 'acknowledge_directive',
        arguments: {
          directiveId: ack.gateID,
          appliedPosture: 'on_track',
          enforced: true,
          note:
            typeof ack.note === 'string' && ack.note.trim()
              ? ack.note.trim()
              : 'Sunrise gate completed.',
        },
      },
      fetchImpl,
    });
    if (call.result?.isError === true) {
      throw new Error('Docket rejected acknowledge_directive.');
    }
    return null;
  }

  const read = await callDocketMcp({
    mcpUrl,
    accessToken,
    sessionId,
    method: 'resources/read',
    params: { uri: 'docket://hub/directive' },
    fetchImpl,
  });
  const directive = extractResourceJson(read.result);
  return translateDirectiveToSunriseGate(directive, { webUrl });
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) {
    chunks.push(chunk);
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main() {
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
