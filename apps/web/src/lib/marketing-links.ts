/**
 * Marketing site — links to sign-in / sign-up.
 *
 * @remarks
 * Now that marketing lives in the same Next.js app as the product, these are
 * plain in-app paths rather than absolute cross-origin URLs. Use with Next's
 * `<Link>` for prefetching, or as `href` on `Button asChild`.
 */

/** Deep link to the sign-up screen (primary conversion target). */
export const signUpUrl = '/sign-up';

/** Deep link to the sign-in screen (returning users). */
export const signInUrl = '/sign-in';

/**
 * Where an already-signed-in reader is sent instead of the auth funnel.
 *
 * @remarks
 * The Hub cockpit — the same landing destination `sign-in/sign-in-client.tsx` uses once a ceremony
 * completes. This is the *destination*, not the entry point: marketing CTAs go through
 * {@link openAppUrl} instead, which resolves to this on the server once the session is confirmed.
 */
export const appHomeUrl = '/today';

/** Application root that resolves signed-in visitors to `/today` and guests to `/sign-in`. */
export const openAppUrl = '/';

/** Authenticated organization chooser for the Docket Pro pricing action. */
export const startDocketProUrl = '/billing/start';
