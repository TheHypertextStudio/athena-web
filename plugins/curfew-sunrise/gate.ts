#!/usr/bin/env node
import { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import { runCli } from './cli.ts';
import {
  DEFAULT_MCP_URL,
  DEFAULT_WEB_URL,
  defaultStatePath,
  isRecord,
  readJsonIfPresent,
  resolveAccessTokenSession,
  writeSecureJson,
} from './oauth.ts';
import type { FetchLike } from './oauth.ts';

const MCP_PROTOCOL_VERSION = '2025-11-25';
const MAX_ITEMS = 20;
const SOURCE_DIR = dirname(fileURLToPath(import.meta.url));

export interface SunriseGateItem {
  readonly title: string;
}

export interface SunriseGateSnapshot {
  readonly schemaVersion: 'sunrise-gate/1';
  readonly gateID: string;
  readonly providerName: 'Docket';
  readonly state: 'open' | 'holding';
  readonly summary: string;
  readonly items: readonly SunriseGateItem[];
  readonly actionTitle: 'Open Docket';
  readonly actionURL: string;
}

export interface CallDocketMcpOptions {
  readonly mcpUrl?: string;
  readonly accessToken: string;
  readonly method: string;
  readonly params?: Record<string, unknown>;
  readonly sessionId?: string | null;
  readonly fetchImpl?: FetchLike;
}

export interface CallDocketMcpResult {
  readonly result: unknown;
  readonly sessionId: string | null;
}

export interface TranslateDirectiveOptions {
  readonly webUrl?: string;
}

export interface RunPluginOptions {
  readonly env?: NodeJS.ProcessEnv;
  readonly stdinText?: string;
  readonly fetchImpl?: FetchLike;
  readonly now?: () => number;
}

export async function callDocketMcp(options: CallDocketMcpOptions): Promise<CallDocketMcpResult> {
  const mcpUrl = options.mcpUrl ?? DEFAULT_MCP_URL;
  const fetchImpl = options.fetchImpl ?? fetch;
  const response = await fetchImpl(mcpUrl, {
    method: 'POST',
    headers: buildMcpHeaders(options.accessToken, options.sessionId),
    body: JSON.stringify({
      jsonrpc: '2.0',
      id: 1,
      method: options.method,
      params: options.params ?? {},
    }),
  });
  if (!response.ok) {
    throw new McpHttpError(response.status);
  }
  const contentType = response.headers.get('content-type') ?? '';
  const body = parseMcpBody(await response.text(), contentType);
  assertNoRpcError(body['error']);
  return {
    result: body['result'],
    sessionId: response.headers.get('mcp-session-id') ?? options.sessionId ?? null,
  };
}

export function translateDirectiveToSunriseGate(
  directive: unknown,
  options: TranslateDirectiveOptions = {},
): SunriseGateSnapshot {
  if (!isRecord(directive) || directive['schemaVersion'] !== 'directive/1') {
    throw new Error('Unsupported Docket directive schemaVersion.');
  }
  const rawId = directive['directiveId'];
  if (typeof rawId !== 'string' || rawId.trim() === '') {
    throw new Error('Docket directive is missing directiveId.');
  }
  const gates: readonly unknown[] = Array.isArray(directive['gates']) ? directive['gates'] : [];
  const dayStart = gates.find((gate: unknown) => isRecord(gate) && gate['kind'] === 'day_start');
  const state = isRecord(dayStart) && dayStart['state'] === 'open' ? 'open' : 'holding';
  const rawPlan: readonly unknown[] = Array.isArray(directive['plan']) ? directive['plan'] : [];
  const rawReason = directive['reason'];
  const summary = typeof rawReason === 'string' ? rawReason.trim().slice(0, 500) : '';

  return {
    schemaVersion: 'sunrise-gate/1',
    gateID: rawId.trim().slice(0, 128),
    providerName: 'Docket',
    state,
    summary,
    items: extractPlanItems(rawPlan),
    actionTitle: 'Open Docket',
    actionURL: options.webUrl ?? DEFAULT_WEB_URL,
  };
}

export async function runPlugin(
  options: RunPluginOptions = {},
): Promise<SunriseGateSnapshot | null> {
  const env = options.env ?? process.env;
  const mcpUrl = (env['DOCKET_MCP_URL'] ?? DEFAULT_MCP_URL).trim();
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? (() => Date.now());
  const baseInput: Omit<ExecuteActionInput, 'accessToken'> = {
    action: (env['CURFEW_SUNRISE_ACTION'] ?? 'check').trim(),
    mcpUrl,
    webUrl: (env['DOCKET_WEB_URL'] ?? DEFAULT_WEB_URL).trim(),
    env,
    stdinText: options.stdinText ?? '',
    fetchImpl,
    now,
  };
  const tokenSession = await resolveAccessTokenSession({ env, mcpUrl, fetchImpl, now });
  return executeWithRefresh(baseInput, tokenSession);
}

interface McpSessionInput {
  readonly mcpUrl: string;
  readonly accessToken: string;
  readonly fetchImpl: FetchLike;
}

interface ReadDirectiveInput {
  readonly mcpUrl: string;
  readonly accessToken: string;
  readonly sessionId: string | null;
  readonly fetchImpl: FetchLike;
}

interface SendAcknowledgeInput {
  readonly mcpUrl: string;
  readonly accessToken: string;
  readonly sessionId: string | null;
  readonly directiveId: string;
  readonly appliedPosture: string;
  readonly note: string;
  readonly fetchImpl: FetchLike;
}

interface ExecuteActionInput {
  readonly action: string;
  readonly mcpUrl: string;
  readonly webUrl: string;
  readonly env: NodeJS.ProcessEnv;
  readonly stdinText: string;
  readonly accessToken: string;
  readonly fetchImpl: FetchLike;
  readonly now: () => number;
}

interface AcknowledgePayload {
  readonly schemaVersion: 'sunrise-gate-ack/1';
  readonly gateID: string;
  readonly note?: string;
}

interface DirectiveTarget {
  readonly directiveId: string;
  readonly appliedPosture: string;
}

interface TokenSessionRef {
  readonly accessToken: string;
  readonly refresh: (() => Promise<string>) | null;
}

class McpHttpError extends Error {
  readonly status: number;

  constructor(status: number) {
    super(`Docket MCP request failed with HTTP ${status}.`);
    this.name = 'McpHttpError';
    this.status = status;
  }
}

function buildMcpHeaders(accessToken: string, sessionId?: string | null): Record<string, string> {
  const headers: Record<string, string> = {
    'content-type': 'application/json',
    accept: 'application/json, text/event-stream',
    authorization: `Bearer ${accessToken}`,
  };
  if (typeof sessionId === 'string' && sessionId !== '') {
    headers['mcp-session-id'] = sessionId;
  }
  return headers;
}

function assertNoRpcError(rpcError: unknown): void {
  if (!isRecord(rpcError)) {
    return;
  }
  const message =
    typeof rpcError['message'] === 'string' && rpcError['message'] !== ''
      ? rpcError['message']
      : 'Docket MCP returned a JSON-RPC error.';
  throw new Error(message);
}

async function executeWithRefresh(
  baseInput: Omit<ExecuteActionInput, 'accessToken'>,
  tokenSession: TokenSessionRef,
): Promise<SunriseGateSnapshot | null> {
  try {
    return await executeAction({ ...baseInput, accessToken: tokenSession.accessToken });
  } catch (error: unknown) {
    if (error instanceof McpHttpError && error.status === 401 && tokenSession.refresh !== null) {
      const refreshedToken = await tokenSession.refresh();
      return executeAction({ ...baseInput, accessToken: refreshedToken });
    }
    throw error;
  }
}

function extractPlanItems(rawPlan: readonly unknown[]): SunriseGateItem[] {
  const items: SunriseGateItem[] = [];
  for (const entry of rawPlan.slice(0, MAX_ITEMS)) {
    if (!isRecord(entry) || typeof entry['title'] !== 'string') {
      continue;
    }
    const title = entry['title'].trim();
    if (title !== '') {
      items.push({ title: title.slice(0, 200) });
    }
  }
  return items;
}

function parseMcpBody(rawText: string, contentType: string): Record<string, unknown> {
  const jsonText = contentType.includes('text/event-stream')
    ? extractLastSseData(rawText)
    : rawText;
  const parsed = JSON.parse(jsonText) as unknown;
  if (!isRecord(parsed)) {
    throw new Error('MCP response did not contain a JSON-RPC object.');
  }
  return parsed;
}

function extractLastSseData(rawText: string): string {
  const dataLines = rawText
    .split(/\r?\n/)
    .filter((line) => line.startsWith('data:'))
    .map((line) => line.slice(5).trim())
    .filter((line) => line !== '');
  const last = dataLines[dataLines.length - 1];
  if (last === undefined) {
    throw new Error('MCP event stream contained no JSON-RPC payload.');
  }
  return last;
}

function extractResourceJson(result: unknown): Record<string, unknown> {
  if (!isRecord(result) || !Array.isArray(result['contents']) || result['contents'].length === 0) {
    throw new Error('MCP resource response contained no contents.');
  }
  const first: unknown = result['contents'][0];
  if (!isRecord(first) || typeof first['text'] !== 'string') {
    throw new Error('MCP resource content did not include text JSON.');
  }
  const parsed = JSON.parse(first['text']) as unknown;
  if (!isRecord(parsed)) {
    throw new Error('MCP resource text did not decode to an object.');
  }
  return parsed;
}

function toolResultText(result: unknown): string {
  if (!isRecord(result) || !Array.isArray(result['content'])) {
    return '';
  }
  const lines: string[] = [];
  for (const entry of result['content']) {
    if (isRecord(entry) && typeof entry['text'] === 'string' && entry['text'] !== '') {
      lines.push(entry['text']);
    }
  }
  return lines.join('\n');
}

function parseAcknowledgePayload(stdinText: string): AcknowledgePayload {
  const parsed = JSON.parse(stdinText) as unknown;
  if (
    !isRecord(parsed) ||
    parsed['schemaVersion'] !== 'sunrise-gate-ack/1' ||
    typeof parsed['gateID'] !== 'string'
  ) {
    throw new Error('Invalid sunrise-gate-ack/1 payload.');
  }
  return {
    schemaVersion: 'sunrise-gate-ack/1',
    gateID: parsed['gateID'],
    ...(typeof parsed['note'] === 'string' ? { note: parsed['note'] } : {}),
  };
}

async function openMcpSession(input: McpSessionInput): Promise<string | null> {
  const init = await callDocketMcp({
    mcpUrl: input.mcpUrl,
    accessToken: input.accessToken,
    method: 'initialize',
    params: {
      protocolVersion: MCP_PROTOCOL_VERSION,
      capabilities: {},
      clientInfo: { name: 'docket-sunrise-plugin', version: '1.0.0' },
    },
    fetchImpl: input.fetchImpl,
  });
  return init.sessionId;
}

async function readCurrentDirective(input: ReadDirectiveInput): Promise<Record<string, unknown>> {
  const read = await callDocketMcp({
    mcpUrl: input.mcpUrl,
    accessToken: input.accessToken,
    sessionId: input.sessionId,
    method: 'resources/read',
    params: { uri: 'docket://hub/directive' },
    fetchImpl: input.fetchImpl,
  });
  return extractResourceJson(read.result);
}

async function sendAcknowledge(input: SendAcknowledgeInput): Promise<CallDocketMcpResult> {
  return callDocketMcp({
    mcpUrl: input.mcpUrl,
    accessToken: input.accessToken,
    sessionId: input.sessionId,
    method: 'tools/call',
    params: {
      name: 'acknowledge_directive',
      arguments: {
        directiveId: input.directiveId,
        appliedPosture: input.appliedPosture,
        enforced: true,
        note: input.note,
      },
    },
    fetchImpl: input.fetchImpl,
  });
}

function readCachedPosture(cached: unknown, gateID: string): string | null {
  if (
    isRecord(cached) &&
    cached['directiveId'] === gateID &&
    typeof cached['posture'] === 'string'
  ) {
    return cached['posture'];
  }
  return null;
}

function directiveTargetFrom(
  directive: Record<string, unknown>,
  fallbackId: string,
): DirectiveTarget {
  return {
    directiveId:
      typeof directive['directiveId'] === 'string' ? directive['directiveId'] : fallbackId,
    appliedPosture: typeof directive['posture'] === 'string' ? directive['posture'] : 'on_track',
  };
}

async function resolveAckTarget(
  input: ExecuteActionInput,
  sessionId: string | null,
  gateID: string,
): Promise<DirectiveTarget> {
  const cached = await readJsonIfPresent(defaultStatePath(input.env)).catch(() => null);
  const posture = readCachedPosture(cached, gateID);
  if (posture !== null) {
    return { directiveId: gateID, appliedPosture: posture };
  }
  return directiveTargetFrom(await readCurrentDirective({ ...input, sessionId }), gateID);
}

async function runAcknowledgeAction(
  input: ExecuteActionInput,
  sessionId: string | null,
): Promise<null> {
  const ack = parseAcknowledgePayload(input.stdinText);
  const trimmedNote = ack.note?.trim() ?? '';
  const note = trimmedNote === '' ? 'Sunrise gate completed.' : trimmedNote;
  const target = await resolveAckTarget(input, sessionId, ack.gateID);
  let call = await sendAcknowledge({ ...input, sessionId, ...target, note });
  if (isNotFoundToolError(call.result)) {
    const latest = directiveTargetFrom(
      await readCurrentDirective({ ...input, sessionId }),
      target.directiveId,
    );
    call = await sendAcknowledge({ ...input, sessionId, ...latest, note });
  }
  if (isRecord(call.result) && call.result['isError'] === true) {
    throw new Error('Docket rejected acknowledge_directive.');
  }
  return null;
}

function isNotFoundToolError(result: unknown): boolean {
  return (
    isRecord(result) &&
    result['isError'] === true &&
    toolResultText(result).toLowerCase().includes('not_found')
  );
}

async function executeAction(input: ExecuteActionInput): Promise<SunriseGateSnapshot | null> {
  const sessionId = await openMcpSession(input);
  if (input.action === 'acknowledge') {
    return runAcknowledgeAction(input, sessionId);
  }
  const directive = await readCurrentDirective({ ...input, sessionId });
  const posture = typeof directive['posture'] === 'string' ? directive['posture'] : null;
  const directiveId =
    typeof directive['directiveId'] === 'string' ? directive['directiveId'] : null;
  if (posture !== null && directiveId !== null) {
    await writeSecureJson(defaultStatePath(input.env), {
      directiveId,
      posture,
      observedAt: new Date(input.now()).toISOString(),
    }).catch(() => undefined);
  }
  return translateDirectiveToSunriseGate(directive, { webUrl: input.webUrl });
}

async function readStdin(): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of process.stdin) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
  }
  return Buffer.concat(chunks).toString('utf8');
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  if (args.length > 0) {
    try {
      await runCli({ args, sourceDir: SOURCE_DIR, runCheck: runPlugin });
    } catch (error: unknown) {
      process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
      process.exitCode = 1;
    }
    return;
  }

  const action = (process.env['CURFEW_SUNRISE_ACTION'] ?? 'check').trim();
  const stdinText = action === 'acknowledge' ? await readStdin() : '';
  try {
    const output = await runPlugin({ env: process.env, stdinText });
    if (output !== null) {
      process.stdout.write(`${JSON.stringify(output)}\n`);
    }
  } catch (error: unknown) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    if (action === 'acknowledge') {
      // Acknowledgments run best-effort so a network or scope issue never blocks Sunrise.
      process.exitCode = 0;
      return;
    }
    process.exitCode = 1;
  }
}

const entry = process.argv[1];
if (entry !== undefined && entry !== '' && pathToFileURL(entry).href === import.meta.url) {
  await main();
}
