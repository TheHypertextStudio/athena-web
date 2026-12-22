import { sameOriginPath } from './same-origin-path';

/** Matches `/invitations/<token>`, with an optional query or hash. */
const INVITATION_PATH = /^\/invitations\/[^/?#]+(?:[?#]|$)/;

/**
 * Add a return target to an auth or onboarding link, so the page after it can send the person on.
 *
 * @param href - The application path to link to, which may already carry a query.
 * @param returnPath - An already-validated application path, or `null` to leave the link alone.
 */
export function withReturnPath(href: string, returnPath: string | null): string {
  if (returnPath === null) return href;
  const query = new URLSearchParams({ callbackURL: returnPath }).toString();
  return `${href}${href.includes('?') ? '&' : '?'}${query}`;
}

/** Build a sign-in URL that returns to one already-validated application path. */
export function signInReturnPath(returnPath: string): string {
  return withReturnPath('/sign-in', returnPath);
}

/**
 * The return target when it is a workspace invitation, otherwise `null`.
 *
 * @remarks
 * An invitation is the one destination that outranks first-run setup. Someone who belongs to no
 * workspace is normally sent to create one, but an invited person already has one waiting.
 *
 * @param returnPath - An already-validated application path.
 */
export function invitationReturnPath(returnPath: string | null): string | null {
  return returnPath !== null && INVITATION_PATH.test(returnPath) ? returnPath : null;
}

/**
 * The token inside an invitation return path, or `null` when the path is not an invitation.
 *
 * @param returnPath - An already-validated application path.
 */
export function invitationToken(returnPath: string | null): string | null {
  const segment = invitationReturnPath(returnPath)?.split(/[/?#]/)[2];
  if (segment === undefined) return null;
  try {
    return decodeURIComponent(segment);
  } catch {
    // A malformed escape can't be a token this app issued.
    return null;
  }
}

/** Where a new account continues: first-run setup, which keeps an invitation if there is one. */
export function onboardingPath(returnPath: string | null, stepOffset?: number): string {
  const href =
    stepOffset === undefined ? '/onboarding' : `/onboarding?stepOffset=${String(stepOffset)}`;
  return withReturnPath(href, invitationReturnPath(returnPath));
}

/**
 * Resolve a return target against the browser's origin, rejecting anything that would leave it.
 *
 * This module deliberately has no dependency on the application shell. Authentication and
 * onboarding import it on their critical path; pulling the shell utility barrel here would also
 * pull the generated offline-route registry and every authenticated page into those bundles.
 */
export function safeSameOriginPath(value: string | null | undefined): string | null {
  if (typeof window === 'undefined') return null;
  return sameOriginPath(value, window.location.origin);
}

/** The safe `?callbackURL=` in the address bar, or `null`. Always `null` on the server. */
export function currentReturnTarget(): string | null {
  if (typeof window === 'undefined') return null;
  return safeSameOriginPath(new URLSearchParams(window.location.search).get('callbackURL'));
}
