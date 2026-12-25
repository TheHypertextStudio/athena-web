/**
 * Paths that belong to the Docket app but may still be opened on this site's address.
 *
 * @remarks
 * The app was served from this address until December 25, 2026. Bookmarks, invitation links and
 * installed copies of the app still open it here, so each of its top-level pages is sent on. The
 * Worker decides with these lists and `cloudflare.config.ts` routes the same paths to the Worker,
 * because a path missing from either one is answered with this site's 404 page.
 */

/** Paths that moved to the app for good. Browsers remember this answer. */
const MOVED_PATHS = [
  '/.well-known/lattice-client.json',
  '/privacy',
  '/terms',
  '/docs',
  '/sign-in',
  '/sign-up',
  '/billing',
] as const;

/** Trees that moved to the app for good, each without the page at its own root. */
const MOVED_TREES = ['/legal', '/docs', '/billing'] as const;

/**
 * App pages, each with everything below it. These are temporary redirects, so this site can use
 * one of the names later without a returning visitor's browser skipping it.
 */
const APP_PAGES = [
  '/about',
  '/athena',
  '/briefs',
  '/calendar',
  '/drafts',
  '/exports',
  '/external-agent',
  '/focus',
  '/inbox',
  '/invitations',
  '/oauth/authorize',
  '/onboarding',
  '/orgs',
  '/plan',
  '/portfolio',
  '/problems',
  '/recover',
  '/search',
  '/settings',
  '/sign-in',
  '/stream',
  '/tasks',
  '/time',
  '/today',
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
  if (MOVED_PATHS.some((path) => path === page)) return 308;
  if (MOVED_TREES.some((root) => isBelow(pathname, root))) return 308;
  if (APP_PAGES.some((root) => page === root || isBelow(page, root))) return 307;
  return null;
}

/** Every path Cloudflare must hand to the Worker so that {@link appRedirectStatus} can answer it. */
export const APP_REDIRECT_ROUTES: readonly string[] = [
  ...new Set([
    ...MOVED_PATHS,
    ...MOVED_TREES.map((root) => `${root}/*`),
    ...APP_PAGES.flatMap((root) => [root, `${root}/*`]),
  ]),
];
