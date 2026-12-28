import { acquireDemoStream } from '@docket/auth/demo-stream-budget';
import { DemoBudgetExceeded } from '@docket/auth/demo-budget';
import { admitDemoRequest, boundedDemoStream } from '../lib/demo-admission';
/**
 * `@docket/api` — the Streamable HTTP MCP server (one `/mcp` endpoint).
 *
 * @remarks
 * Implements the MCP Streamable HTTP transport (spec 2025-11-25) over a single Hono
 * route handling POST (JSON-RPC) and GET (SSE). Every request: (1) passes the Origin
 * DNS-rebinding guard and resolves a Better Auth session via {@link resolveMcpContext}
 * (cookie OR Bearer) — a 401 Problem otherwise; then (2) gets a FRESH, identity-bound
 * {@link McpServer} + stateless {@link WebStandardStreamableHTTPServerTransport}
 * (required because the stateless transport is single-use per request). Tools and
 * resources reuse the same `db` + {@link canActor} engine as the RPC routers.
 *
 * OAuth 2.1 Resource-Server discovery metadata + Dynamic Client Registration are a
 * documented follow-up; for now the Better Auth session/bearer guard IS the auth.
 */
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import type { Implementation } from '@modelcontextprotocol/sdk/types.js';
import { auth } from '@docket/auth';
import { publicProblemTitle } from '../contracts/errors';
import type { Context } from 'hono';

import { env } from '../env';
import { ApiError, RateLimitedError, ConflictError, NotFoundError, problemTypeUrl } from '../error';
import type { McpContext } from './auth';
import { attachStream, notifyLog } from './notify';
import {
  createSession,
  endSession,
  type LiveSession,
  resolveSession,
  SESSION_HEADER,
} from './session-registry';
import { oauthIssuer, resolveMcpContext } from './auth';
import { createMcpCatalog } from './catalog';
import type { ProvenanceBase } from '../lib/provenance/context';
import { type DeclaredClientInfo, mcpProvenance } from './provenance';
import { registerPrompts } from './prompts';
import { REPLY_FORMATTING_GUIDANCE, SKILL_INSTRUCTIONS, registerSkills } from './skills';
import { withRequestScope } from './request-context';
import { registerResources } from './resources';
import { isNotificationOnly, type JsonRpcMessageBody, rpcMessages } from './rpc-messages';
import { SERVED_ICONS } from '../routes/brand-icons';
import { challenge401, challenge403, CONNECT_SCOPES, hasScope, TOOL_SCOPE } from './scope';
import { installTaskProtocolHandlers } from './task-protocol';
import { taskStoreForContext } from './task-store';
import { registerTools } from './tools';
import { TEMPLATE_GUIDANCE } from './template-guidance';

/** Replaced with the root release version by the production artifact build. */
declare const __DOCKET_RELEASE_VERSION__: string;

/** The repository release version, with a stable fallback for source-mode tests and development. */
const repoVersion =
  typeof __DOCKET_RELEASE_VERSION__ === 'string' ? __DOCKET_RELEASE_VERSION__ : '0.0.0';

/** The web app's public origin, with no trailing slash — also the source for {@link authorizationServerMetadata}. */
const WEB_ORIGIN = env.WEB_URL.replace(/\/$/, '');

/**
 * The advertised MCP server identity.
 *
 * @remarks
 * The icons are the ones this server serves itself (`routes/brand-icons.ts`), not the web app's
 * copies of the same artwork: the MCP schema asks a client to prefer icons "from the same domain as
 * the client/server", and Docket's web and API origins are two different hosts. The origin comes
 * from the canonical resource URL so it cannot disagree with the `resource` the Protected Resource
 * Metadata document publishes. Only the PNGs are advertised — a client MUST support `image/png` and
 * need not decode the `.ico` served for the pre-connection `/favicon.ico` guess.
 *
 * A function rather than a constant because a constant would read the environment at import, and
 * `mcp-server-default-url.test.ts` unsets `API_URL` before importing this file.
 *
 * @returns The `serverInfo` block sent in every `initialize` result.
 */
export function serverInfo(): Implementation {
  const origin = new URL(env.MCP_RESOURCE_URL ?? env.API_URL).origin;
  return {
    name: 'docket',
    title: 'Docket',
    version: repoVersion,
    description:
      'Search, read, and update tasks, projects, and initiatives in Docket. Add comments and status updates, and work within cycles.',
    websiteUrl: WEB_ORIGIN,
    icons: SERVED_ICONS.filter((icon) => icon.mimeType === 'image/png').map((icon) => ({
      src: `${origin}${icon.path}`,
      mimeType: icon.mimeType,
      sizes: [...icon.sizes],
    })),
  };
}

/**
 * Build a fresh MCP server for one request, bound to the authenticated caller.
 *
 * @remarks
 * A new instance per request is required by the stateless Streamable HTTP transport
 * (which handles exactly one request) and keeps each server pinned to a single
 * identity so authorization can never cross requests.
 *
 * @param ctx - The authenticated MCP caller.
 * @param sessionId - The MCP or Athena session the server is bound to.
 * @param provenance - Where the caller's changes come from; derived from `ctx` when omitted.
 * @returns the configured {@link McpServer} with tools + resources registered.
 */
export function buildServer(
  ctx: McpContext,
  sessionId: string | null = null,
  provenance: ProvenanceBase = mcpProvenance(ctx, sessionId),
): McpServer {
  const tasksEnabled = env.MCP_TASKS_ENABLED;
  // Everything advertised here is delivered (mcp-notifications.md §5). `resources.subscribe` and
  // `logging` are real: the notification channel is a session-scoped SSE stream this server owns
  // directly (see `notificationStream`), and the write→notify hop rides Postgres LISTEN/NOTIFY so
  // it survives `--max-instances=10` with no session affinity. `listChanged` is advertised on all
  // three lists; only the tool list actually fires one, when a grant change alters what the
  // caller may call.
  const server = new McpServer(serverInfo(), {
    instructions: `${SKILL_INSTRUCTIONS}

${REPLY_FORMATTING_GUIDANCE}

${TEMPLATE_GUIDANCE}

Use view_work_graph for questions about remaining project work, blockers, upcoming dependencies, or how programs and initiatives fit together. It returns a read-only graph with visible external context and expandable completed work.

Proactively use view_workload during scheduling, daily planning, adding work, and feasibility discussions. Use the human caller’s local date, timezone, and explicit day-hours budget. Explain missing estimates and workspace scope. Viewing capacity never authorizes scheduling or rescheduling.`,
    capabilities: {
      tools: { listChanged: true },
      resources: { subscribe: true, listChanged: true },
      prompts: { listChanged: true },
      completions: {},
      logging: {},
      ...(tasksEnabled
        ? { tasks: { list: {}, cancel: {}, requests: { tools: { call: {} } } } }
        : {}),
    },
    ...(tasksEnabled ? { taskStore: taskStoreForContext(ctx, sessionId) } : {}),
  });
  const catalog = createMcpCatalog(server, { tasksEnabled });
  registerTools(catalog, ctx, sessionId, provenance);
  registerResources(catalog, ctx);
  registerPrompts(catalog, ctx);
  registerSkills(catalog);
  catalog.installListHandlers(ctx);
  catalog.installSubscriptionHandlers(ctx, sessionId);
  // Overrides the SDK's own auto-installed tasks/get + tasks/cancel handlers (installed above by
  // the `taskStore` constructor option) with the spec-literal `tasks/get`/`tasks/update`/
  // `tasks/cancel`/`subscriptions/listen` surface — see task-protocol.ts's own remarks for why.
  if (tasksEnabled) installTaskProtocolHandlers(server, ctx, sessionId);
  return server;
}

/**
 * The canonical Resource Server URI advertised to MCP clients (mcp-surface.md §2.3).
 *
 * @remarks
 * `MCP_RESOURCE_URL` (e.g. `https://api.docket.app/mcp`) when configured; otherwise the
 * conventional `<request-origin>/mcp`, derived per request, so discovery still works in a
 * dev deploy that has not set the canonical URL.
 *
 * @param c - The Hono context (for the request origin fallback).
 * @returns the canonical RS URI with no trailing slash.
 */
function canonicalResourceUrl(c: Context): string {
  if (env.MCP_RESOURCE_URL) return env.MCP_RESOURCE_URL.replace(/\/$/, '');
  const url = new URL(c.req.url);
  return `${url.origin}/mcp`;
}

/**
 * The Protected Resource Metadata URL the `WWW-Authenticate` challenges point at
 * (RFC 9728 §3.1, the `/mcp` sub-path form).
 *
 * @param c - The Hono context.
 * @returns the absolute `…/.well-known/oauth-protected-resource/mcp` URL.
 */
function resourceMetadataUrl(c: Context): string {
  const origin = new URL(canonicalResourceUrl(c)).origin;
  return `${origin}/.well-known/oauth-protected-resource/mcp`;
}

/**
 * Render an RFC 9457 Problem response for an MCP auth/transport failure.
 *
 * @remarks
 * On 401 it emits the full mcp-surface.md §2.6 challenge — `Bearer
 * resource_metadata="…/.well-known/oauth-protected-resource/mcp", scope="work:read"` — so
 * a spec-compliant client can discover the Authorization Server and run the
 * connect→discover→consent flow.
 *
 * @param c - The Hono context.
 * @param err - The thrown error.
 * @returns the `application/problem+json` Response.
 */
function problem(c: Context, err: unknown): Response {
  const apiErr =
    err instanceof ApiError ? err : new ApiError(500, 'internal', 'Internal server error');
  c.header('Content-Type', 'application/problem+json');
  if (apiErr.status === 401) {
    c.header('WWW-Authenticate', challenge401(resourceMetadataUrl(c)));
  }
  return c.json(
    {
      type: problemTypeUrl(apiErr.code),
      title: publicProblemTitle(apiErr.code),
      status: apiErr.status,
      code: apiErr.code,
    },
    apiErr.status,
  );
}

/**
 * Serve the OAuth 2.0 Protected Resource Metadata document (RFC 9728) for `/mcp`.
 *
 * @remarks
 * Mounted at both `/.well-known/oauth-protected-resource` and the `…/mcp` sub-path
 * (mcp-surface.md §2.3). Advertises the canonical resource URI, the single Docket AS
 * issuer (`MCP_ISSUER_URL`), the {@link CONNECT_SCOPES} set, and `bearer_methods_supported`
 * so a client can locate the AS, register/consent, and mint an audience-bound token.
 *
 * `scopes_supported` lists `offline_access` alongside the five capability scopes because
 * RFC 9728 §2 defines the field as the scope values "used in authorization requests to the
 * authorization server for this resource" — not the resource's own capabilities — and
 * `offline_access` genuinely is one of them. Omitting it would let a client that intersects
 * this document with the `WWW-Authenticate` hint drop it and lose its refresh token.
 *
 * @param c - The Hono context.
 * @returns the PRM JSON document.
 */
export function protectedResourceMetadata(c: Context): Response {
  const resource = canonicalResourceUrl(c);
  // The issuer identifier is Better Auth's mount point, not the API origin — that is what the AS
  // advertises and what it stamps into `iss`, so a client that discovers the AS from here lands
  // directly on its real document instead of relying on the compatibility redirect below.
  const issuer = oauthIssuer() ?? `${new URL(resource).origin}/api/auth`;
  return c.json({
    resource,
    authorization_servers: [issuer],
    scopes_supported: [...CONNECT_SCOPES],
    bearer_methods_supported: ['header'],
  });
}

/**
 * Serve the OAuth 2.0 Authorization Server metadata document (RFC 8414).
 *
 * @remarks
 * The single Docket AS is Better Auth mounted at `/api/auth`, whose `oauthProvider` plugin
 * serves the canonical discovery document (with `issuer`, the authorization/token/registration
 * endpoints, `jwks_uri`, `introspection_endpoint`, etc.) at
 * `<issuer>/api/auth/.well-known/oauth-authorization-server` — relative to its base path, NOT
 * at the RFC 8414 root location. This handler fetches that document IN-PROCESS (`auth.handler`
 * directly, no network round trip) rather than redirecting to it, because one field needs to be
 * rewritten before a client ever sees it: `authorization_endpoint`.
 *
 * Better Auth generates every URL in its own document from `BETTER_AUTH_URL` — the API origin —
 * because it has no idea the web app's `next.config.ts` also proxies `/api/auth/*` same-origin.
 * That proxy is not incidental: it is the ONLY place the caller's session cookie is valid, since
 * `BETTER_AUTH_COOKIE_DOMAIN` is deliberately unset in production (host-only cookies — sharing
 * one across `*.<apex>` would also hand it to unrelated sites on that same registrable
 * domain, e.g. the company's own site). `/oauth2/authorize` is the one AS endpoint that checks
 * that cookie; every other endpoint here (token, register, jwks, introspect, revoke) is
 * credential-free PKCE/client-auth and is left exactly as Better Auth generated it, still on the
 * API origin. Advertising the raw API-origin authorize URL — what shipped before this — sent
 * every real client's browser straight past the one place the cookie is valid: a user with a
 * genuinely active session still landed on `/sign-in` because the authorize endpoint they were
 * sent to could never see it.
 *
 * `server.ts` mounts this at TWO paths, and both matter: the bare
 * `/.well-known/oauth-authorization-server` only covers a client discovering an issuer with NO
 * path component, which ours (`.../api/auth`) is not. RFC 8414 §3.1 requires the well-known
 * segment inserted BEFORE the issuer's path for that case —
 * `/.well-known/oauth-authorization-server/api/auth` — and that is the form the official MCP
 * SDK's `discoverAuthorizationServerMetadata` actually tries first. Without it mounted, DCR
 * fails for every spec-compliant client: they never learn the real `registration_endpoint`, so
 * `Client.connect()` errors before ever reaching `/oauth2/register` (confirmed against
 * production via `discoverOAuthServerInfo()` from `@modelcontextprotocol/sdk`).
 *
 * @param c - The Hono context.
 * @returns the AS metadata document, with `authorization_endpoint` repointed at the web origin.
 */
export async function authorizationServerMetadata(c: Context): Promise<Response> {
  const resource = canonicalResourceUrl(c);
  const issuer = env.MCP_ISSUER_URL?.replace(/\/$/, '') ?? new URL(resource).origin;
  const upstream = await auth.handler(
    new Request(`${issuer}/api/auth/.well-known/oauth-authorization-server`),
  );
  const metadata = (await upstream.json()) as Record<string, unknown>;
  return c.json({
    ...metadata,
    issuer: oauthIssuer() ?? metadata['issuer'] ?? `${issuer}/api/auth`,
    authorization_endpoint: `${WEB_ORIGIN}/api/auth/oauth2/authorize`,
  });
}

/** How often the notification stream writes a comment frame to survive proxy idle reaping. */
const HEARTBEAT_MS = 25_000;

/** What an `initialize` request declared about the client. */
interface InitializeParams {
  readonly protocolVersion: string | null;
  readonly clientInfo: DeclaredClientInfo;
}

/** A string field of a value, or null when the value is not an object or the field not a string. */
function stringField(value: unknown, key: string): string | null {
  if (typeof value !== 'object' || value === null) return null;
  const field: unknown = Reflect.get(value, key);
  return typeof field === 'string' ? field : null;
}

/** The session a request presented, proven to belong to its caller; null when it presented none. */
async function presentedSession(ctx: McpContext, headers: Headers): Promise<LiveSession | null> {
  const id = headers.get(SESSION_HEADER);
  return id ? resolveSession(ctx, id) : null;
}

/**
 * The provenance of a request's tool calls, with the client version it declared on this request's
 * `initialize` or, failing that, on the one that opened its session.
 */
function requestProvenance(
  ctx: McpContext,
  sessionId: string | null,
  body: unknown,
  live: LiveSession | null,
): ProvenanceBase {
  const declared = initializeParams(body)?.clientInfo ?? live?.clientInfo ?? null;
  return mcpProvenance(ctx, sessionId, declared);
}

/** The `initialize` request in a parsed body, when there is one. */
function initializeParams(body: unknown): InitializeParams | null {
  const message = rpcMessages(body).find((candidate) => candidate.method === 'initialize');
  if (!message) return null;
  const info: unknown =
    typeof message.params === 'object' && message.params !== null
      ? Reflect.get(message.params, 'clientInfo')
      : null;
  return {
    protocolVersion: stringField(message.params, 'protocolVersion'),
    clientInfo: { name: declaredLabel(info, 'name'), version: declaredLabel(info, 'version') },
  };
}

/** The longest client-declared label kept. Real client names and versions are a few words. */
const DECLARED_LABEL_MAX = 100;

/**
 * A client-declared `clientInfo` label, trimmed, stripped of control characters, and capped.
 *
 * @remarks
 * The client writes this string, and it is stored on the session and copied into provenance, so
 * it is bounded here rather than trusted. A blank label is no label.
 */
function declaredLabel(info: unknown, key: string): string | null {
  const raw = stringField(info, key);
  if (raw === null) return null;
  // eslint-disable-next-line no-control-regex -- stripping control characters is the point
  const label = raw.replace(/[\u0000-\u001f\u007f]/gu, '').trim();
  return label ? label.slice(0, DECLARED_LABEL_MAX) : null;
}

/**
 * Hold the server→client SSE stream for one session.
 *
 * @remarks
 * Frames are enqueued straight onto the `ReadableStream` from the notify callback — its queue is
 * the buffer, so there is no pending array or wake promise to keep in step. A `setInterval`
 * heartbeat keeps proxies from reaping an idle connection, and the abort listener is the single
 * teardown path.
 *
 * One stream per session — a second GET gets 409, matching the transport spec's own rule — so a
 * reconnecting client cannot silently end up with two half-fed channels.
 *
 * @param c - The Hono context for the GET.
 * @param sessionId - The session this stream belongs to.
 * @returns the SSE response.
 */
async function notificationStream(c: Context, sessionId: string): Promise<Response> {
  const encoder = new TextEncoder();
  // Claim the session's stream before committing to a response, so a second GET can still be
  // answered with a real 409 rather than a 200 whose body immediately errors.
  let push: ((text: string) => void) | undefined;
  let teardown: ((closeController: boolean) => void) | undefined;
  const detach = await attachStream(sessionId, (frame) => push?.(`data: ${frame}\n\n`));
  if (!detach) {
    return problem(c, new ConflictError('Only one notification stream is allowed per session'));
  }

  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      // Enqueue straight from the notify callback: a ReadableStream already has the queue an
      // earlier version reimplemented as a pending-buffer plus a wake promise.
      push = (text) => {
        controller.enqueue(encoder.encode(text));
      };
      // A comment frame keeps proxies from reaping an idle connection. Held as an interval rather
      // than a per-iteration timeout, which leaked a live timer for every frame that arrived first.
      const heartbeat = setInterval(() => push?.(': ping\n\n'), HEARTBEAT_MS);
      // Both a client disconnect and a reader cancel land here, and they can both fire for one
      // stream — so teardown is idempotent and closes the controller only on the abort path.
      teardown = (closeController) => {
        if (push === undefined) return;
        push = undefined;
        clearInterval(heartbeat);
        detach();
        if (closeController) controller.close();
      };
      c.req.raw.signal.addEventListener('abort', () => teardown?.(true), { once: true });
    },
    cancel() {
      teardown?.(false);
    },
  });

  return new Response(stream, {
    headers: {
      'Content-Type': 'text/event-stream',
      'Cache-Control': 'no-cache, no-transform',
      Connection: 'keep-alive',
      'Mcp-Session-Id': sessionId,
    },
  });
}

interface ToolsCallParams {
  readonly name?: unknown;
}

/** A `tools/call` JSON-RPC request body (the only shape the scope preflight inspects). */
interface ToolsCallBody {
  readonly method?: unknown;
  readonly params?: ToolsCallParams | undefined;
}

/** JSON-RPC request IDs are strings or integer numbers. */
type JsonRpcRequestId = string | number;

interface ActiveMcpRequest {
  cancel(reason?: string): void;
}

interface CancellationNotification {
  readonly requestId: JsonRpcRequestId;
  readonly reason?: string | undefined;
}

const activeMcpRequests = new Map<string, ActiveMcpRequest>();

/** Parse a request body text to JSON, returning `null` on empty/malformed input. */
function safeJson(text: string): unknown {
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

/** Convert a JSON-RPC request ID to a collision-resistant process-local map key. */
function requestKey(id: JsonRpcRequestId): string {
  return `${typeof id}:${String(id)}`;
}

/** Whether `value` is a JSON-RPC request ID. */
function isRequestId(value: unknown): value is JsonRpcRequestId {
  return typeof value === 'string' || (typeof value === 'number' && Number.isInteger(value));
}

/** Whether a request is task-augmented and must be cancelled via `tasks/cancel`. */
function isTaskAugmentedRequest(message: JsonRpcMessageBody): boolean {
  if (typeof message.params !== 'object' || message.params === null) return false;
  return 'task' in message.params;
}

/**
 * IDs for in-progress requests that may be cancelled by `notifications/cancelled`.
 *
 * @remarks
 * `initialize` and task-augmented requests are excluded because the MCP spec gives each
 * of those flows distinct cancellation rules.
 */
function cancellableRequestIds(body: unknown): readonly JsonRpcRequestId[] {
  return rpcMessages(body)
    .filter(
      (message) =>
        message.jsonrpc === '2.0' &&
        typeof message.method === 'string' &&
        message.method !== 'initialize' &&
        isRequestId(message.id) &&
        !isTaskAugmentedRequest(message),
    )
    .map((message) => message.id as JsonRpcRequestId);
}

/** Extract fire-and-forget cancellation notifications from a parsed JSON-RPC body. */
function cancellationNotifications(body: unknown): readonly CancellationNotification[] {
  return rpcMessages(body)
    .filter((message) => message.jsonrpc === '2.0' && message.method === 'notifications/cancelled')
    .map((message): CancellationNotification | null => {
      const params =
        typeof message.params === 'object' && message.params !== null
          ? (message.params as { readonly requestId?: unknown; readonly reason?: unknown })
          : null;
      if (!params || !isRequestId(params.requestId)) return null;
      if (typeof params.reason === 'string')
        return { requestId: params.requestId, reason: params.reason };
      return { requestId: params.requestId };
    })
    .filter((message): message is CancellationNotification => Boolean(message));
}

/**
 * Handle a body that needs no MCP server: cancellations, or nothing but notifications.
 *
 * @param body - The parsed request body: one message or a batch.
 * @returns True when the body is dealt with and the caller only has to accept it.
 */
function acceptNotifications(body: unknown): boolean {
  const cancellations = cancellationNotifications(body);
  for (const cancellation of cancellations) {
    activeMcpRequests.get(requestKey(cancellation.requestId))?.cancel(cancellation.reason);
  }
  // Clients send bursts of `roots/list_changed`. Building a server registers every tool, which is
  // most of what a request costs, and nothing here would read the message.
  return cancellations.length > 0 || isNotificationOnly(body);
}

/**
 * The required scope for a parsed JSON-RPC body when it is a `tools/call`, else null.
 *
 * @remarks
 * Best-effort and non-throwing: a body that is not a recognized `tools/call` for a known
 * tool yields `null` (the transport then handles it normally). When it IS a known tool,
 * its §3.2 scope is returned so {@link mcpHandler} can emit the §2.6 403 step-up challenge
 * at the transport layer BEFORE dispatch — the exact escalation path for a read-only agent.
 */
function toolScopeForBody(body: unknown): (typeof TOOL_SCOPE)[string] | null {
  if (typeof body !== 'object' || body === null) return null;
  const { method, params } = body as ToolsCallBody;
  if (method !== 'tools/call' || typeof params?.name !== 'string') return null;
  return TOOL_SCOPE[params.name] ?? null;
}

/**
 * Emit the §2.6 403 `insufficient_scope` step-up Problem when a `tools/call` needs a scope
 * the caller's token lacks, or `null` to proceed.
 *
 * @param c - The Hono context.
 * @param ctx - The authenticated caller (its verified scopes).
 * @param body - The already-parsed request body.
 * @returns a 403 Problem Response, or `null` when scope is satisfied / not applicable.
 */
function scopeStepUp(c: Context, ctx: McpContext, body: unknown): Response | null {
  let required = toolScopeForBody(body);
  if (
    !required &&
    ctx.scopes.includes('time:progress') &&
    ctx.scopes.every((scope) => scope === 'time:progress' || scope === 'offline_access') &&
    typeof body === 'object' &&
    body !== null &&
    (body as ToolsCallBody).method === 'tools/call'
  ) {
    required = 'work:read';
  }
  if (!required || hasScope(ctx.scopes, required)) return null;
  c.header('Content-Type', 'application/problem+json');
  c.header('WWW-Authenticate', challenge403(resourceMetadataUrl(c), required, ctx.scopes));
  return c.json(
    {
      type: problemTypeUrl('insufficient_scope'),
      title: `This operation requires the '${required}' scope`,
      status: 403,
      code: 'insufficient_scope',
      scope: required,
    },
    403,
  );
}

/** Close transport resources after the response stream completes or is cancelled. */
function responseWithCleanup(response: Response, cleanup: () => void): Response {
  let cleaned = false;
  const cleanupOnce = (): void => {
    if (cleaned) return;
    cleaned = true;
    cleanup();
  };

  if (!response.body) {
    cleanupOnce();
    return response;
  }

  const reader: ReadableStreamDefaultReader<Uint8Array> = response.body.getReader();
  const body = new ReadableStream<Uint8Array>({
    async start(controller) {
      try {
        for (;;) {
          const chunk = await reader.read();
          if (chunk.done) {
            cleanupOnce();
            controller.close();
            return;
          }
          controller.enqueue(chunk.value);
        }
      } catch (err) {
        cleanupOnce();
        controller.error(err);
      }
    },
    async cancel(reason) {
      cleanupOnce();
      await reader.cancel(reason);
    },
  });

  return new Response(body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

/**
 * The Hono handler for `POST`/`GET` `/mcp` (Streamable HTTP).
 *
 * @remarks
 * Authenticates first (Origin guard + Bearer/cookie session resolution, incl. the
 * audience-bound token's verified scopes), then — for a `tools/call` POST — runs the §2.6
 * scope step-up preflight: a token whose scope set does not cover the requested tool gets a
 * 403 `insufficient_scope` with the step-up `WWW-Authenticate` header, so a read-only client
 * can re-authorize for the missing scope. Otherwise it delegates the raw web `Request` to a
 * fresh stateless transport and returns its web `Response` (JSON for POST, SSE for GET). On
 * auth failure it returns a Problem and never constructs an MCP server.
 *
 * @param c - The Hono context for the `/mcp` request.
 * @returns the transport's Response, a 403 step-up Problem, or a Problem on auth failure.
 */
export async function mcpHandler(c: Context): Promise<Response> {
  let ctx: McpContext;
  try {
    ctx = await resolveBudgetedMcpContext(c);
  } catch (err) {
    return problem(c, err);
  }

  // Prove a presented session belongs to this caller before it can address anything. A mismatch
  // is a miss, not a denial, so a guessed id cannot confirm a session exists.
  let live: LiveSession | null;
  try {
    live = await presentedSession(ctx, c.req.raw.headers);
  } catch (err) {
    return problem(c, err);
  }
  const session = live ? live.id : null;

  // `DELETE` ends a session and drops its subscriptions (mcp-notifications.md §4.1).
  if (c.req.raw.method === 'DELETE') {
    if (!session) return problem(c, new NotFoundError('Session not found'));
    await endSession(ctx, session);
    return new Response(null, { status: 204 });
  }

  // `GET` is the server→client notification stream. It is owned here rather than by the SDK
  // transport because it must outlive the request that opened it, and because a stateless
  // per-request transport has nowhere to keep it.
  if (c.req.raw.method === 'GET') {
    if (!session) return problem(c, new NotFoundError('Session not found'));
    return reviewerNotificationStream(c, session);
  }

  // Read the body once so we can both run the scope preflight AND hand an intact request to
  // the transport (the web `Request` body is a single-use stream).
  let raw = c.req.raw;
  let body: unknown = null;
  let mintedSession: string | null = null;
  if (raw.method === 'POST') {
    const text = await raw.clone().text();
    body = safeJson(text);

    if (acceptNotifications(body)) return new Response(null, { status: 202 });

    const stepUp = scopeStepUp(c, ctx, body);
    if (stepUp) {
      // A refusal the caller can act on: the 403 carries the challenge, but a client watching the
      // notification stream also gets told which tool it lost and why, without having to correlate
      // an HTTP status back to the call it made.
      if (session) {
        const refused = toolScopeForBody(body);
        // Not defensively ignored: `.catch(() => undefined)` here exists for a real notifyLog
        // failure (e.g. a transient DB error), which isn't practical to force deterministically
        // in a test without mocking notifyLog itself and risking masking a real regression in it.
        void notifyLog(session, 'warning', {
          event: 'tool_scope_refused',
          // A progress-only caller can also be refused for an unmapped tool.
          ...(refused ? { requiredScope: refused } : {}),
        }).catch(() => undefined);
      }
      return stepUp;
    }

    const initialize = initializeParams(body);
    // A client completing `initialize` without a session gets one, so it can open the stream.
    if (!session && initialize) {
      mintedSession = await createSession(ctx, initialize.protocolVersion, initialize.clientInfo);
    }
    // Rebuild the request from the buffered text since `clone()` above already tee'd it.
    raw = new Request(raw.url, { method: raw.method, headers: raw.headers, body: text });
  }

  const sessionId = session ?? mintedSession;
  const server = buildServer(ctx, sessionId, requestProvenance(ctx, sessionId, body, live));
  const transport = new WebStandardStreamableHTTPServerTransport({});
  await server.connect(transport);
  const activeIds = raw.method === 'POST' ? [...new Set(cancellableRequestIds(body))] : [];
  let cleaned = false;
  const cleanup = (reason?: string): void => {
    if (cleaned) return;
    cleaned = true;
    for (const id of activeIds) {
      const key = requestKey(id);
      const active = activeMcpRequests.get(key);
      // Not defensively ignored: the false path — a later request that reused the same JSON-RPC
      // id has already overwritten this map entry — is a real (if narrow) client-bug race, only
      // reachable by two genuinely concurrent requests sharing one id and racing this cleanup
      // against the second request's own registration; not practical to force deterministically
      // without an injectable pause point this function does not have.
      if (active?.cancel === activeEntry.cancel) activeMcpRequests.delete(key);
    }
    if (reason) console.info(`MCP request cancelled: ${reason}`);
    void transport.close();
    void server.close();
  };
  const activeEntry: ActiveMcpRequest = {
    cancel: (reason) => {
      cleanup(reason);
    },
  };
  for (const id of activeIds) activeMcpRequests.set(requestKey(id), activeEntry);

  try {
    // The scope wraps dispatch, so anything the tool body reaches — descriptor resolution most of
    // all — can send a server→client request without that server being threaded through every
    // signature between here and there.
    const response = await withRequestScope(server.server, () => transport.handleRequest(raw));
    const withCleanup = responseWithCleanup(response, cleanup);
    if (!mintedSession) return withCleanup;
    // Hand the new session id back on the `initialize` response so the client can open the
    // notification stream and address subscriptions.
    const headers = new Headers(withCleanup.headers);
    headers.set('Mcp-Session-Id', mintedSession);
    return new Response(withCleanup.body, {
      status: withCleanup.status,
      statusText: withCleanup.statusText,
      headers,
    });
  } catch (err) {
    cleanup();
    throw err;
  }
}

const reviewerDemos = new WeakMap<Context, string>();

/** Authenticate and admit both human and registered-agent reviewer calls before dispatch. */
async function resolveBudgetedMcpContext(c: Context): Promise<McpContext> {
  const ctx = await resolveMcpContext(c.req.raw.headers);
  const subject =
    ctx.principal.kind === 'user'
      ? { userId: ctx.principal.userId }
      : { organizationId: ctx.principal.orgId };
  const demoId = await admitDemoRequest(c, subject);
  if (demoId) reviewerDemos.set(c, demoId);
  return ctx;
}

/** Share the same bounded reviewer stream slots with browser REST streams. */
async function reviewerNotificationStream(c: Context, sessionId: string): Promise<Response> {
  const demoId = reviewerDemos.get(c);
  if (!demoId) return notificationStream(c, sessionId);
  let release: (() => Promise<void>) | undefined;
  try {
    release = await acquireDemoStream(demoId);
    return boundedDemoStream(await notificationStream(c, sessionId), release);
  } catch (error) {
    if (release) await release();
    return problem(
      c,
      error instanceof DemoBudgetExceeded ? new RateLimitedError(error.retryAfter) : error,
    );
  }
}
