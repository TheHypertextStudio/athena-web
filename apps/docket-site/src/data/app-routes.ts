/**
 * Paths that belong to the Docket app but may still be opened on this site's address.
 *
 * @remarks
 * The app was served from this address until December 25, 2026. Bookmarks, invitation links and
 * installed copies of the app still open it here, so each of its top-level pages is sent on. The
 * Worker decides with these lists and `cloudflare.config.ts` routes the same paths to the Worker,
 * because a path missing from either one is answered with this site's 404 page.
 */

/**
 * Paths that moved to the app for good. Browsers remember this answer.
 *
 * @remarks
 * `/.well-known/lattice-client.json` must stay out of every list here. Accounts linked to Lovelace
 * before the move still renew with that file's address as their client ID, and Lovelace refuses a
 * client ID that redirects. `public/.well-known/lattice-client.json` answers for them.
 */
const MOVED_PATHS = ['/privacy', '/terms', '/sign-in', '/sign-up'] as const;

/** Trees that moved to the app for good, each without the page at its own root. */
const MOVED_SUBTREES = ['/legal'] as const;

/**
 * Auth, MCP, invite, and workspace deep-link trees that moved permanently to the app (exact root
 * and everything below it), excluding `/oauth/callback/native/android` which stays served locally.
 */
const MOVED_PAGE_TREES = [
  '/accept-invite',
  '/api/auth',
  '/billing',
  '/calendar',
  '/docs',
  '/inbox',
  '/initiatives',
  '/invite',
  '/library',
  '/oauth',
  '/orgs',
  '/programs',
  '/projects',
  '/settings',
  '/tasks',
  '/today',
] as const;

/**
 * Additional app pages, each with everything below it. These are temporary redirects, so this site
 * can use one of the names later without a returning visitor's browser skipping it.
 */
const APP_PAGES = [
  '/about',
  '/athena',
  '/briefs',
  '/drafts',
  '/exports',
  '/external-agent',
  '/focus',
  '/invitations',
  '/onboarding',
  '/plan',
  '/portfolio',
  '/problems',
  '/recover',
  '/search',
  '/sign-in',
  '/stream',
  '/time',
  '/workspaces',
] as const;

/** Whether `pathname` is below `root`, not counting `root` itself. */
function isBelow(pathname: string, root: string): boolean {
  return pathname.startsWith(`${root}/`);
}

/**
 * Decide whether a request belongs to the app.
 *
 * @param pathname - The requested path, without its query string.
 * @returns the redirect status to answer with, or `null` when this site owns the path.
 */
export function appRedirectStatus(pathname: string): 307 | 308 | null {
  const page = pathname.length > 1 ? pathname.replace(/\/+$/, '') : pathname;
  if (page === '/oauth/callback/native/android') return null;
  if (MOVED_PATHS.some((path) => path === page)) return 308;
  if (MOVED_SUBTREES.some((root) => isBelow(pathname, root))) return 308;
  if (MOVED_PAGE_TREES.some((root) => page === root || isBelow(page, root))) return 308;
  if (APP_PAGES.some((root) => page === root || isBelow(page, root))) return 307;
  return null;
}

/** Every path Cloudflare must hand to the Worker so that {@link appRedirectStatus} can answer it. */
export const APP_REDIRECT_ROUTES: readonly string[] = [
  ...new Set([
    ...MOVED_PATHS,
    ...MOVED_SUBTREES.map((root) => `${root}/*`),
    ...MOVED_PAGE_TREES.flatMap((root) => [root, `${root}/*`]),
    ...APP_PAGES.flatMap((root) => [root, `${root}/*`]),
  ]),
];
