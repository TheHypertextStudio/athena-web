import { NextResponse, type NextRequest } from 'next/server';

import { isWorkerApplicationHost, type WorkerRuntimeConfig } from './lib/worker-runtime-config';
import { workerRequestConfig } from './lib/worker-request-context';

/**
 * Authenticated route-group top-level segments — the surfaces that require a session.
 *
 * @remarks
 * An explicit list rather than a catch-all with exclusions, so marketing (`/`), `/onboarding`,
 * `/open`, the auth screens, and every static asset are untouched by construction. The list is kept
 * in lockstep with {@link config}'s matcher by `apps/web/tests/auth/entry-gate.test.ts` — the
 * matcher cannot be derived from this array at runtime because Next statically analyses the
 * exported `config` at build time.
 *
 * Every folder in the `(app)` route group belongs here, and that test reads the folders to check. A
 * missing one fails twice: a signed-out visitor loses the page they asked for, and the layout
 * cannot tell which route its document was built for, so later navigation keeps the old page.
 */
const PROTECTED_SEGMENTS: readonly string[] = [
  'today',
  'plan',
  'focus',
  'inbox',
  'stream',
  'portfolio',
  'tasks',
  'calendar',
  'plan',
  'search',
  'settings',
  'athena',
  'drafts',
  'exports',
  'external-agent',
  'invitations',
  'time',
  'workspaces',
  'orgs',
  'billing',
];

/**
 * Whether `pathname` addresses an authenticated application or Focus surface.
 *
 * @param pathname - The request pathname, always starting with `/`.
 * @returns `true` when the first path segment is one of the protected `(app)` segments.
 */
export function isProtectedPath(pathname: string): boolean {
  const segment = pathname.split('/')[1] ?? '';
  return PROTECTED_SEGMENTS.includes(segment);
}

/**
 * Whether the request carries a Better Auth session cookie *at all*.
 *
 * @remarks
 * Name-matched with `endsWith` so both the dev cookie (`better-auth.session_token`) and the
 * production `__Secure-`-prefixed variant count. This is deliberately a presence check and nothing
 * more: absence is a *certainty* that there is no session (the cookie is the only thing that could
 * carry one), which is why the redirect below is safe without a network call. Presence proves
 * nothing — the token may be expired or revoked — so a present cookie falls through to the
 * authoritative `readServerSession()` check in the `(app)` layout.
 *
 * @param request - The incoming request.
 * @returns `true` when any cookie name ends with `better-auth.session_token`.
 */
function hasSessionCookie(request: NextRequest): boolean {
  return request.cookies
    .getAll()
    .some((cookie) => cookie.name.endsWith('better-auth.session_token'));
}

/**
 * The visitor's real host: `x-forwarded-host` behind the dev reverse proxy, `host` in production,
 * or `request.nextUrl.host` as the last resort.
 *
 * @remarks
 * Shared by every host-sensitive decision this module makes. `x-forwarded-host` must win because
 * behind the dev reverse proxy `request.nextUrl`/`Host` carries the loopback host Next was
 * actually reached on, not the one the browser is on.
 *
 * @param request - The incoming request.
 * @returns The host, with any port still attached.
 */
function requestHost(request: NextRequest): string {
  return (
    request.headers.get('x-forwarded-host') ?? request.headers.get('host') ?? request.nextUrl.host
  );
}

/**
 * The absolute `/sign-in` URL to bounce an obviously-signed-out request to.
 *
 * @remarks
 * Built from the browser-facing host so a redirect never sends the browser to a loopback host it
 * cannot reach, and so the host-scoped session cookie rides the trip back. See {@link requestHost}.
 *
 * @param request - The incoming request.
 * @param returnPath - Where to send the user after they authenticate (`pathname` + `search`).
 * @returns The absolute sign-in URL carrying a `callbackURL`.
 */
function signInUrl(request: NextRequest, returnPath: string): URL {
  const host = requestHost(request);
  const proto =
    request.headers.get('x-forwarded-proto') ?? request.nextUrl.protocol.replace(':', '');
  const url = new URL(`${proto}://${host}/sign-in`);
  url.searchParams.set('callbackURL', returnPath);
  return url;
}

/**
 * The product's own canonical hostname, read directly from `process.env` rather than through
 * `@docket/env/web`.
 *
 * @remarks
 * This module must stay importable with zero environment configured — every existing test proves
 * that today — so it reads the raw, Next-inlined `NEXT_PUBLIC_APP_URL` rather than going through
 * `createEnv`'s fail-fast validation, which would throw at import time in any environment (or
 * test) that hasn't configured the full validated contract this module doesn't otherwise need.
 *
 * @returns The bare hostname, or `undefined` when unset or unparsable.
 */
function ownHostname(config?: WorkerRuntimeConfig): string | undefined {
  if (config) return config.appHostname;
  const appUrl = process.env['NEXT_PUBLIC_APP_URL'];
  if (appUrl === undefined) return undefined;
  try {
    return new URL(appUrl).hostname;
  } catch {
    return undefined;
  }
}

/**
 * Docket's own shared brief host, read directly from `process.env` for the same reason as
 * {@link ownHostname}.
 *
 * @returns The bare hostname, or `undefined` when unset.
 */
function briefHostname(config?: WorkerRuntimeConfig): string | undefined {
  if (config) return config.briefHostname;
  return process.env['NEXT_PUBLIC_BRIEF_HOST'];
}

/**
 * The legacy application host that must remain reachable while passkeys still use the old RP.
 *
 * @remarks
 * A passkey can only authenticate on its original relying-party domain. During an RP migration,
 * the old Docket host therefore remains an application host long enough for a signed-in person to
 * generate recovery codes. Deriving the host from the configured RP avoids a permanent legacy-host
 * exception: once the RP matches the canonical application host, this function returns
 * `undefined` and the old host returns to normal custom-domain routing.
 *
 * The `docket.` prefix is deliberately narrow. Treating every RP subdomain as an application host
 * would misclassify the shared brief host after the migration.
 *
 * @returns The temporary legacy application hostname, or `undefined` outside an RP migration.
 */
function transitionalPasskeyRecoveryHostname(config?: WorkerRuntimeConfig): string | undefined {
  if (config) return config.recoveryHostname;
  const rpId = process.env.NEXT_PUBLIC_PASSKEY_RP_ID;
  const canonicalHost = ownHostname();
  if (!rpId || canonicalHost === undefined || rpId === canonicalHost) return undefined;
  return `docket.${rpId}`;
}

/**
 * Whether `host` is a Portless hostname that routes to this local product stack.
 *
 * @remarks
 * Portless assigns a branch checkout a host such as
 * `entity-identity.docket.localhost`, while Next inlines the canonical
 * `docket.localhost` from `.env.local` into this module. Those two names do
 * not match, but neither can be a customer-owned public brief domain.
 * Treating the prefixed host as a custom domain rewrites ordinary application
 * paths to `/briefs/domain/*` before the app can render them.
 *
 * @param host - The lower-level host selected by the browser or reverse proxy.
 * @returns `true` when the host belongs to the Portless local development domain.
 */
function isPortlessAppHost(host: string): boolean {
  return host === 'docket.localhost' || host.endsWith('.docket.localhost');
}

/**
 * Whether a host belongs to the application rather than a published public brief.
 *
 * @param host - The browser-facing hostname without a port.
 * @param canonicalHost - The configured canonical application hostname.
 * @returns `true` for canonical, local, and temporary passkey-recovery application hosts.
 */
function isApplicationHost(
  host: string,
  canonicalHost: string,
  config?: WorkerRuntimeConfig,
): boolean {
  if (config) return isWorkerApplicationHost(host, config);
  return (
    host === canonicalHost ||
    host === transitionalPasskeyRecoveryHostname(config) ||
    isPortlessAppHost(host)
  );
}

/** Preserve old daily links while moving planning into its own layout. */
function legacyPlanningRedirect(request: NextRequest): NextResponse | null {
  if (request.nextUrl.pathname !== '/plan' || request.nextUrl.searchParams.get('view') !== 'day')
    return null;
  const activity = request.nextUrl.clone();
  activity.pathname = '/plan/day';
  activity.searchParams.delete('view');
  return NextResponse.redirect(activity);
}

function entryRedirect(request: NextRequest): NextResponse | null {
  const legacy = legacyPlanningRedirect(request);
  if (legacy) return legacy;
  const { pathname, search } = request.nextUrl;
  return isProtectedPath(pathname) && !hasSessionCookie(request)
    ? NextResponse.redirect(signInUrl(request, `${pathname}${search}`))
    : null;
}

/**
 * Two request-time responsibilities: restore the browser-facing host for proxied API calls, and
 * gate the authenticated `(app)` surfaces.
 *
 * @remarks
 * **Host restore (`/api/auth/*`, `/v1/*`).** The dev stack puts the browser two reverse-proxy hops
 * from the Hono API:
 *
 * ```
 * browser -> portless(:443) -> Next(:webPort) -> [next.config rewrite] -> portless -> API
 * ```
 *
 * portless forwards upstream with `Host: 127.0.0.1:<port>` and the real host only in
 * `x-forwarded-host`. Next's rewrite to `API_URL` then re-derives its own outbound
 * `x-forwarded-host` from that loopback `Host` -- discarding the real host -- so the API
 * resolves its Better Auth base to the `BETTER_AUTH_URL` fallback (`api.docket.localhost`)
 * instead of the host the user is actually on (`docket.localhost`).
 *
 * For most calls that's harmless (session cookies are host-only and ride the same-origin
 * XHR). But Better Auth's `oAuthProxy` builds an absolute proxy-callback URL from the
 * request's resolved host, so a wrong host sends the OAuth round-trip -- and its session
 * cookie + post-login redirect -- to `api.docket.localhost`, breaking sign-in on the host
 * the user is browsing.
 *
 * Copying `x-forwarded-host` back onto `Host` makes Next's rewrite re-derive the correct
 * `x-forwarded-host`, so the API sees the true browser host and OAuth stays same-origin.
 * In production (single proxy hop, `Host` already correct) `x-forwarded-host` equals `Host`,
 * so this is a no-op.
 *
 * **Entry gate.** A request for an authenticated surface carrying no session cookie at all is
 * redirected to `/sign-in?callbackURL=…` here, before Next renders anything. That is the cheap,
 * certain half of protected-route enforcement and it costs no network call; the expensive,
 * authoritative half lives in the route-group layout, which every other case falls through to.
 *
 * Every matched protected request also carries its own path forward in `x-docket-pathname`
 * (`pathname` + `search`), because Next gives a layout no other way to learn the request path and
 * the layout needs it to build a `callbackURL` that returns the user where they were headed.
 *
 * There is deliberately **no** cookie check for `/sign-in` or `/sign-up`. Cookie presence cannot
 * distinguish a valid session from a stale one, so an optimistic redirect here paired with the
 * layout's authoritative one would bounce a stale cookie between the two forever.
 *
 * **Public brief addresses.** A request arriving on any host other than an application host is, by
 * construction, either Docket's shared brief host or a workspace's verified custom domain — DNS
 * only routes those hosts to this deployment at all when a brief needs serving. During a passkey
 * RP migration, the old `docket.<rp-id>` host remains an application host until recovery codes can
 * move the account to the new RP. Public brief hosts are rewritten to two internal shapes:
 * - **shared brief host** (`host === briefHostname(runtime)`): many workspaces coexist there, so the
 *   short address still needs a workspace segment — `<briefHost>/<workspace>/<slug>` rewrites to
 *   `/briefs/<workspace>/<slug>` (`app/(public)/briefs/[workspace]/[slug]/page.tsx`).
 * - **anything else** (a verified custom domain): the host itself already identifies exactly one
 *   workspace, so `<domain>/<slug>` rewrites to `/briefs/domain/<slug>`
 *   (`app/(public)/briefs/domain/[slug]/page.tsx`) — no workspace segment to carry.
 *
 * Either way the rewrite returns immediately, before any of the app's own routing or auth logic
 * runs — none of it applies to a public, unauthenticated read. See {@link isApplicationHost} for
 * the hosts that bypass this rewrite.
 *
 * @param request - The incoming request.
 * @returns The sign-in redirect, the public-brief rewrite, or a `next()` carrying any rewritten
 *   request headers.
 */
export function proxy(request: NextRequest): NextResponse {
  const runtime = workerRequestConfig();
  const own = ownHostname(runtime);
  const host = requestHost(request).split(':')[0];
  if (own !== undefined && host !== undefined && !isApplicationHost(host, own, runtime)) {
    const briefUrl = request.nextUrl.clone();
    // Bare root (`/`) must not become a trailing-slash target (`/briefs/`): Next's own
    // trailing-slash redirect never resolves for a path that arrived via `rewrite()` rather than a
    // real navigation, so the request hangs indefinitely instead of reaching a 404.
    const suffix = briefUrl.pathname === '/' ? '' : briefUrl.pathname;
    briefUrl.pathname =
      host === briefHostname(runtime) ? `/briefs${suffix}` : `/briefs/domain${suffix}`;
    return NextResponse.rewrite(briefUrl);
  }

  const { pathname, search } = request.nextUrl;
  const redirect = entryRedirect(request);
  if (redirect) return redirect;
  const protectedPath = isProtectedPath(pathname);

  const forwardedHost = request.headers.get('x-forwarded-host');
  const restoreHost = forwardedHost !== null && forwardedHost !== request.headers.get('host');

  if (!protectedPath && !restoreHost) {
    return NextResponse.next();
  }

  const headers = new Headers(request.headers);
  if (restoreHost) headers.set('host', forwardedHost);
  if (protectedPath) headers.set('x-docket-pathname', `${pathname}${search}`);
  return NextResponse.next({ request: { headers } });
}

/**
 * The paths this middleware runs on.
 *
 * @remarks
 * `/api/auth/*` and `/v1/*` are the reverse-proxied API paths that need the host restored. The
 * named `/today`, `/focus`, … entries are authenticated route-group top-level segments — each as
 * both the bare path and its subtree — which need the session gate. Written out as literals
 * because Next statically analyses this export at build time and cannot evaluate a derived array;
 * the two lists are held in sync by `apps/web/tests/auth/entry-gate.test.ts`.
 *
 * The final regex entry is deliberately a catch-all-with-exclusions rather than another named
 * literal: it exists solely so the public-brief host check above can run on an arbitrary
 * workspace slug, which — unlike the fixed `(app)` segments — has no fixed list to write out. It
 * excludes Next internals, the two already-matched API prefixes, the already-canonical `/briefs`
 * prefix, and anything with a file extension (favicons, the manifest, images) since no published
 * slug ever contains a dot. It changes nothing for a request on the product's own host: `proxy`
 * only acts on it when the host differs.
 */
export const config = {
  matcher: [
    '/api/auth/:path*',
    '/v1/:path*',
    '/today',
    '/today/:path*',
    '/plan',
    '/plan/:path*',
    '/focus',
    '/focus/:path*',
    '/inbox',
    '/inbox/:path*',
    '/stream',
    '/stream/:path*',
    '/portfolio',
    '/portfolio/:path*',
    '/tasks',
    '/tasks/:path*',
    '/calendar',
    '/calendar/:path*',
    '/plan',
    '/plan/:path*',
    '/search',
    '/search/:path*',
    '/settings',
    '/settings/:path*',
    '/athena',
    '/athena/:path*',
    '/drafts',
    '/drafts/:path*',
    '/exports',
    '/exports/:path*',
    '/external-agent',
    '/external-agent/:path*',
    '/invitations',
    '/invitations/:path*',
    '/time',
    '/time/:path*',
    '/workspaces',
    '/workspaces/:path*',
    '/orgs',
    '/orgs/:path*',
    '/billing',
    '/billing/:path*',
    '/((?!_next|v1|api|briefs|.*\\..*).*)',
  ],
};

/** The protected `(app)` segments, exported for the matcher-sync contract test. */
export const protectedSegments: readonly string[] = PROTECTED_SEGMENTS;
