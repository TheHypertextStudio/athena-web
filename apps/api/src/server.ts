/**
 * `@docket/api` — runtime entrypoint.
 *
 * @remarks
 * Boot order: response identity → CORS → canonical redirect → version assertion → session →
 * `/api/auth/*` (Better Auth) → the
 * `/internal/*` machine edges (webhooks/ingest/cron/oauth-callback, each self-authed) → the
 * `/admin` staff app → the `/v1` public app → health/openapi/docs → the Problem `onError`.
 * Three typed surfaces are kept apart: the public `/v1` app (`AppType`), the staff `/admin`
 * app (`AdminAppType`), and the un-typed `/internal/*` machine edges.
 * Loading the empty `@docket/api/rpc-contract` facade does not start this server; only
 * `node dist/server.js` / `tsx watch src/server.ts` does.
 */
import type { IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import { uploadBytesRoutes } from './routes/uploads';
import { serve } from '@hono/node-server';
import {
  auth,
  SECURITY_EVENTS_MAX_BODY_BYTES,
  SECURITY_EVENTS_WEBHOOK_BASE_PATH,
  handleDocketSecurityEvent,
  pruneUndecryptableJwks,
  readStoredOAuthToken,
} from '@docket/auth';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { requestId } from 'hono/request-id';
import { secureHeaders } from 'hono/secure-headers';

import { adminApp, app } from './app';
import { sessionMiddleware } from './auth/session-middleware';
import {
  principalMiddleware,
  requireSessionForNonGet,
  requireSessionPrincipal,
} from './auth/principal-middleware';
import { restProtectedResourceMetadata } from './auth/rest-resource-metadata';
import type { AppEnv } from './context';
import { registerPublicApiBoundary } from './api-version-middleware';
import { getContainer } from './container';
import { resolveTrustedOrigins } from './cors';
import { auditSealedCredentials } from './lib/credential-recovery';
import { flushDeferredWork } from './lib/after-response';
import { startDevScheduler } from './dev-scheduler';
import { env } from './env';
import { onError } from './error';
import { unmatchedRoute } from './lib/unmatched-route';
import { cimdAuthorizeMiddleware } from './mcp/cimd';
import { mcpAppSandboxHandler } from './mcp/apps/sandbox';
import { authorizationServerMetadata, mcpHandler, protectedResourceMetadata } from './mcp/server';
import { registerOpenapi } from './openapi';
import { healthRoutes } from './routes/health';
import { brandIcons } from './routes/brand-icons';
import calendarWebhook from './routes/calendar-webhook';
import cron from './routes/cron';
import inboundMail from './routes/inbound-mail';
import ingest from './routes/ingest';
import ingestLinearAgent from './routes/ingest-linear-agent';
import ingestAgentSurface from './routes/ingest-agent-surface';
import twilioVoice from './routes/twilio-voice';
import { dispatchRelayUpgrade } from './routes/twilio-relay-socket';
import internalDemo from './routes/internal-demo';
import internalNotifications from './routes/internal-notifications';
import internalAthenaExecution from './routes/internal-athena-execution';
import { meAccountExportDownload } from './routes/me-account';
import publicBriefs from './routes/publish-public';
import { settingsImages } from './routes/settings-images';
import timePublic from './routes/time-public';
import waitlistRoutes from './routes/waitlist';
import streamSse from './routes/stream-sse';
import integrationsGithub from './routes/integrations-github';
import integrationsLinearAgentOAuth from './routes/integrations-linear-agent-oauth';
import integrationsMcpOAuth from './routes/integrations-mcp-oauth';
import integrationsSlack from './routes/integrations-slack';
import latticeOAuth from './routes/lattice-oauth';
import { latticeClientMetadata } from './routes/lattice-client-metadata';
import { createOpenaiAppsChallengeRoutes } from './routes/openai-apps-challenge';
import webhooks from './routes/webhooks';
import oauthStubProvider from './lib/oauth-stub-provider';
import { MAX_REQUEST_BYTES, rejectOversizedBody } from './lib/http-limits';

import { demoAdmissionMiddleware } from './lib/demo-admission';

const trustedOrigins = resolveTrustedOrigins(env);

/** The root HTTP server: global middleware, the auth mount, the `/v1` app, and docs. */
export const server = new Hono<AppEnv>();

// A correlation id on every request and every response, from Hono's own middleware. The
// unhandled-error log records method and path but had no way to tie a client's report of a
// failure to the server-side line that recorded it; `X-Request-Id` is that thread.
server.use('*', requestId());

// The browser-facing hardening this API had none of: `nosniff`, HSTS, a referrer policy, and
// the rest of Hono's defaults. An API that returns user-supplied file bytes (attachments,
// document images) especially wants `X-Content-Type-Options: nosniff`, so a stored file cannot
// be re-interpreted as something executable by a browser that guesses at its type.
//
// Two defaults are deliberately overridden, because `secureHeaders` applies its headers AFTER
// the handler and therefore silently overrules any route that decided otherwise:
//
// - `crossOriginResourcePolicy` defaults to `same-origin`, which would stop the product app
//   from rendering an `<img>` served by this API. The two are separate origins by design, so
//   `same-origin` would be a false statement about the deployment, and a browser-only breakage
//   no test here would catch.
// - `xFrameOptions` is off because exactly one document on this server is *meant* to be framed
//   cross-origin — the MCP Apps sandbox, whose whole purpose is to isolate third-party widget
//   HTML on an origin other than the host page's. It constrains framing precisely, with
//   `frame-ancestors` naming the web app; a blanket `SAMEORIGIN` would overwrite that and break
//   it. Framing a JSON response is not an attack this header meaningfully prevents.
server.use('*', secureHeaders({ crossOriginResourcePolicy: 'cross-origin', xFrameOptions: false }));

registerPublicApiBoundary(server, trustedOrigins);

// Domain ownership is public deployment metadata. Serve it before session resolution so a
// verifier never needs account access or a database lookup to fetch the configured proof.
server.route('/', createOpenaiAppsChallengeRoutes(env.OPENAI_APPS_CHALLENGE));
// Provider-agnostic RFC 8417/8935 security-event push webhook (e.g. Google RISC at /google).
// Authenticated cryptographically by the signed SET itself, so it runs before session resolution.
// A signed event is a few kilobytes, so the limit stops a larger body before it is read.
server.post(
  `${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/:provider`,
  bodyLimit({
    maxSize: SECURITY_EVENTS_MAX_BODY_BYTES,
    onError: () => rejectOversizedBody(SECURITY_EVENTS_MAX_BODY_BYTES),
  }),
  (c) =>
    handleDocketSecurityEvent(c.req.param('provider'), c.req.raw, env, {
      readStoredToken: readStoredOAuthToken,
    }),
);

// Root middleware resolves identity before reading reviewer bodies, so rejected traffic cannot
// consume the ordinary upload allowance. The REST ceiling also covers root-mounted downloads/streams.
server.use(
  '/mcp',
  bodyLimit({ maxSize: 8 * 1024 * 1024, onError: () => rejectOversizedBody(8 * 1024 * 1024) }),
);
server.use(
  '/api/auth/sign-in/demo-link',
  bodyLimit({ maxSize: 4096, onError: () => rejectOversizedBody(4096) }),
);
server.use('*', sessionMiddleware);
server.use('*', principalMiddleware);
server.use('*', demoAdmissionMiddleware);
server.use(
  '/v1/*',
  bodyLimit({ maxSize: MAX_REQUEST_BYTES, onError: () => rejectOversizedBody() }),
);

// CIMD preflight (mcp-surface.md §2.6): Better Auth resolves authorize clients by exact
// `client_id`, so URL-form MCP client ids must be fetched/validated/upserted into the OAuth
// client table BEFORE the authorize handler runs. Registered ahead of `/api/auth/*` so it
// wraps only the OAuth authorize route; non-URL client ids pass straight through.
//
// No separate consent-forcing guard is needed here (unlike the deprecated `mcp()` plugin,
// which only routed to the consent page when the client sent `prompt=consent`):
// `oauthProvider()`'s authorize handler checks for prior consent by default and always
// prompts when none covers the requested scopes.
server.use('/api/auth/oauth2/authorize', cimdAuthorizeMiddleware);
server.on(['POST', 'GET'], '/api/auth/*', (c) => auth.handler(c.req.raw));
// The MCP Streamable HTTP endpoint lives OUTSIDE the typed `AppType` routes (like
// `/api/auth`): it carries its own Origin + session guard and is not part of the RPC
// contract consumed by `hc<AppType>`.
server.use('/mcp', bodyLimit({ maxSize: MAX_REQUEST_BYTES, onError: () => rejectOversizedBody() }));
server.on(['POST', 'GET', 'DELETE'], '/mcp', mcpHandler);
// The MCP Apps sandbox proxy. The spec requires a web host to wrap third-party widget HTML in a
// frame served from a DIFFERENT origin than the host page; this API is that origin. The document
// is inert — no session, no data, and a CSP that forbids it from making any request at all.
server.get('/mcp/apps/sandbox', mcpAppSandboxHandler);
// OAuth 2.1 RS discovery (mcp-surface.md §2.3): the Protected Resource Metadata document
// (RFC 9728, served at both the bare path and the `/mcp` sub-path) the `WWW-Authenticate`
// challenge points at, plus the Authorization Server metadata pointer (RFC 8414).
server.get('/.well-known/oauth-protected-resource', protectedResourceMetadata);
server.get('/.well-known/oauth-protected-resource/mcp', protectedResourceMetadata);
server.get('/.well-known/oauth-protected-resource/v1', restProtectedResourceMetadata);
server.get('/.well-known/oauth-authorization-server', authorizationServerMetadata);
// RFC 8414 §3.1: an issuer with a path component (ours is `<origin>/api/auth`) is discovered
// with the well-known segment inserted BEFORE that path, not at the bare root above — the form
// every spec-compliant client (including the official MCP SDK) actually probes first. Confirmed
// missing via `discoverOAuthServerInfo()` returning no `authorizationServerMetadata` at all
// against production; see `authorizationServerMetadata`'s remarks in `mcp/server.ts`.
server.get('/.well-known/oauth-authorization-server/api/auth', authorizationServerMetadata);
// The Docket mark, on this origin. An MCP client draws its connector card before it authenticates,
// so it never sees `serverInfo.icons` and guesses `/favicon.ico` — which this server answered with
// a 405. See `routes/brand-icons.ts`.
server.route('/', brandIcons);
server.route('/', latticeClientMetadata);
// URL-form client identifiers (CIMD) are the current MCP OAuth preference. This document is
// public and contains no tenant, user, or credential data; authorization servers fetch it while
// connecting any remote MCP server to Athena.
server.get('/.well-known/mcp-client.json', (c) =>
  c.json({
    client_id: `${env.API_URL}/.well-known/mcp-client.json`,
    client_name: 'Docket Athena',
    redirect_uris: [`${env.API_URL}/internal/integrations/mcp/callback`],
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    token_endpoint_auth_method: 'none',
  }),
);
// Internal machine edges (webhooks, ingestion, cron, OAuth callback) live OUTSIDE the public
// `/v1` API and outside any typed contract, under a single `/internal/*` umbrella. Each carries
// its own auth (Stripe/provider signatures, `CRON_SECRET`, signed OAuth state) — they are NOT
// session-gated by `requireAuth` (which only guards the `/v1` app).
server.route('/internal/billing', webhooks);
server.route('/internal/ingest', ingest);
server.route('/internal/ingest/agents', ingestAgentSurface);
// A separate Hono sub-app mounted at the same `/internal/ingest` prefix as `ingest` above (its
// own dedicated handler, not a third case bolted onto `ingest.ts`'s Observer pipeline — see
// `ingest-linear-agent.ts`'s module remarks): together they cover `/linear`, `/github`, and
// `/linear-agent`, with no path collision.
server.route('/internal/ingest', ingestLinearAgent);
server.route('/internal/notifications', internalNotifications);
server.route('/internal/athena/execution', internalAthenaExecution);
server.route('/internal/integrations/github', integrationsGithub);
server.route('/internal/integrations/linear-agent', integrationsLinearAgentOAuth);
server.route('/internal/integrations/mcp', integrationsMcpOAuth);
server.route('/internal/integrations/slack', integrationsSlack);
server.route('/internal/integrations/lattice', latticeOAuth);
// Inbound telephony. A machine edge like the others: self-authed by the Twilio request
// signature, outside `/v1`, and never session-gated — the caller is a telephone.
server.route('/internal/telephony/twilio', twilioVoice);
server.route('/internal/cron', cron);
// The local/test-only fake OAuth 2.0 identity provider behind the `test-oauth` generic-oauth
// provider (the fixture that lets an OAuth-provider sign-in be exercised as a real ceremony,
// since production auth must be verified end-to-end — see `packages/auth/src/auth-builder.ts` and
// `lib/oauth-stub-provider.ts`'s module remarks). Gated exactly like `startDevScheduler` below:
// the route is not registered AT ALL outside `local`/`test` (not merely 404ing), so it is
// structurally impossible to reach in production — `oauth-stub-provider.ts`'s own per-request
// gate is a second, independent line of defense on top of this one.
if (env.APP_MODE === 'local' || env.APP_MODE === 'test') {
  server.route('/api/auth-test/oauth-stub', oauthStubProvider);
  // Demo tooling that rewrites a seeded workspace's history for release captures. Same gate, for
  // the same reason, and `routes/internal-demo.ts` re-checks it per request.
  server.route('/internal/demo', internalDemo);
}
// Provider push-notification webhooks: NOT under `/internal` (Docket registers this exact URL
// directly with each provider, e.g. Google's `channels.watch`, rather than calling it itself),
// but still outside `/v1`/OpenAPI — a machine edge like the ones above, self-authed per provider
// (Google: the channel/token/resource-id headers, never the request body).
server.route('/webhooks/calendar', calendarWebhook);
// Athena's inbound mail. Beside the calendar webhook for the same structural reason: Docket
// registers this exact URL with the receiving provider, so it is a public machine edge that
// authenticates itself (the provider's signature over the raw body), not an internal call.
server.route('/webhooks/mail', inboundMail);
// User-facing non-RPC edges that stay on `/v1`: the SSE live stream, and the binary account
// export download (GET registered before the typed app so its path matches; the typed app still
// owns POST /v1/me/account/exports).
server.use('/v1/stream/*', requireSessionPrincipal);
server.use('/v1/me/account/exports/:exportId/file', requireSessionPrincipal);
// Local byte capabilities authorize themselves; bytes never pass the session/OAuth control plane.
server.route('/v1/file-uploads', uploadBytesRoutes);
server.route('/v1/stream', streamSse);
server.route('/v1/me/account/exports', meAccountExportDownload);
// The anonymous published-brief read. Mounted HERE, before the typed `/v1` app, precisely so it
// is not inside it: the `/v1` app gates every route it owns on a session, and carving a prefix
// exemption into that gate would make "no `/v1` route is accidentally public" a claim about a
// pattern match rather than about structure. See `routes/publish-public.ts`.
server.route('/v1/public', publicBriefs);
// Selected avatars retain their public image behavior; the route only serves current record
// references and cannot address private artifacts or arbitrary object keys.
server.route('/v1/public/settings-images', settingsImages);
// The token-authorized "what am I working on" read, mounted for the same structural reason as
// the published brief above: it must not live inside the session-gated `/v1` app. Its
// credential-free CORS policy is declared by path in `cors.ts`. See `routes/time-public.ts`.
server.use('/v1/public/time/status', requireSessionForNonGet);
server.route('/v1/public/time', timePublic);
server.route('/v1/public/waitlist', waitlistRoutes);
// The internal staff back-office (`AdminAppType`) under `/admin`, self-gated by staffMiddleware
// — separate from the public `/v1` app and absent from the public spec.
server.use('/admin/*', requireSessionPrincipal);
server.route('/', adminApp);
server.route('/', app);
server.route('/v1/health', healthRoutes);
registerOpenapi(server, app, adminApp);
// Registered after every route so it can ask the finished router which methods a path does
// accept, and turn Hono's plain-text default 404 into the Problem shape every other failure
// on this API already uses.
server.notFound(unmatchedRoute(server));
server.onError(onError);

// `getContainer()` is memoized-lazy, so `configureNotificationTransports` (a container-build side
// effect — see container.ts) previously ran only once *something* happened to call `getContainer()`
// first. Most requests do, transitively, but `POST /v1/me/recovery-codes` dispatches a notification
// directly and never touches the container — so on a cold process, hitting it before anything else
// did left the module-level transports unset and the route 500'd with "Notification transports were
// never configured". Forcing the build here, unconditionally, before the server accepts its first
// request, makes the container's own stated contract ("configured once via
// configureNotificationTransports... at process startup") actually true instead of order-dependent.
const nodeServer = serve({ fetch: server.fetch, port: env.PORT });
nodeServer.on('upgrade', (request: IncomingMessage, socket: Duplex) => {
  dispatchRelayUpgrade(request, socket);
});

console.log(`▶ Docket API listening on :${String(env.PORT)}`);

// Bind the port before doing any of this, and survive it failing.
//
// The container build reaches its dependencies, and a dependency that is unreachable rather
// than broken does not fail — it waits. Building before `serve()` therefore put every one of
// those waits in front of the listening socket, so an unreachable database produced a process
// that was alive, silent, and had no port open. The platform can only see the port, so it read
// that as a container that never started, replaced it, and the replacement did the same thing:
// a total outage of every route, including the ones that need nothing from the database, and
// no log line to say why.
//
// Listening first inverts that. The process answers immediately, each route fails on its own
// terms while its dependency is down, and the health checks report what is actually wrong
// instead of the whole service disappearing.
// The build itself still has to be eager. `getContainer()` is memoized-lazy, so
// `configureNotificationTransports` (a container-build side effect — see container.ts) would
// otherwise run only once something happened to call `getContainer()` first. Most requests do,
// transitively, but `POST /v1/me/recovery-codes` dispatches a notification directly and never
// touches the container, so on a cold process, hitting it before anything else did left the
// module-level transports unset and the route 500'd. This call runs in the same synchronous
// turn as `serve()` above, so it still completes before the event loop can deliver a request —
// the contract container.ts states ("configured once... at process startup") holds.
try {
  getContainer();
} catch (error) {
  // Deliberately not fatal, and deliberately logged: a route that needs the container will
  // still fail loudly on its own, and the ones that do not should keep serving.
  console.error('Container build failed at startup; continuing to serve', error);
}

// Clear JWKS rows left encrypted under a rotated BETTER_AUTH_SECRET so Better Auth regenerates
// a valid signing key instead of failing every authenticated session lookup with HTTP 500.
void pruneUndecryptableJwks()
  .then((pruned) => {
    if (pruned > 0) {
      console.warn(`Pruned ${String(pruned)} undecryptable JWKS row(s) after secret rotation.`);
    }
  })
  .catch((error: unknown) => {
    console.error('JWKS recovery check failed at startup; continuing to serve', error);
  });

// Flag connected integrations whose sealed credentials can no longer be unlocked under the active
// CREDENTIALS_ENCRYPTION_KEY so the UI surfaces reconnect prompts up front.
void auditSealedCredentials()
  .then((flagged) => {
    if (flagged > 0) {
      console.warn(
        `Flagged ${String(flagged)} integration(s) for reconnection after encryption key rotation.`,
      );
    }
  })
  .catch((error: unknown) => {
    console.error('Sealed credential audit failed at startup; continuing to serve', error);
  });

// Local dev has no Cloud Scheduler, so run the account sweeps in-process (export/deletion).
if (env.APP_MODE === 'local') startDevScheduler();

// Cloud Run sends SIGTERM before SIGKILL; finish in-flight requests then exit cleanly.
// Work a request deferred (activity events, search indexing, mention reconciliation — see
// `lib/after-response`) outlives the response by design, so the drain has to include it: exiting
// as soon as the sockets close would discard exactly the writes that were moved off the
// critical path.
process.on('SIGTERM', () => {
  nodeServer.close(() => {
    void flushDeferredWork().finally(() => process.exit(0));
  });
});
