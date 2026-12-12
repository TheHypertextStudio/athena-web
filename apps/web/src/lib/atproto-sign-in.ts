/**
 * `lib/atproto-sign-in` — the browser side of signing in with, or linking, an ATProto account.
 *
 * @remarks
 * Bluesky and other ATProto apps share accounts that can live on any server, so the person names
 * theirs by handle or by server address rather than by a provider button alone. Every call here goes to the `@docket/atproto-auth` plugin under
 * `/api/auth`, the same origin as the rest of auth, so the session cookie flows as usual.
 *
 * Copy is owned here, never taken from the server: callers branch on the stable error codes the
 * plugin defines (`ATPROTO_ERROR_CODES` and its `ATPROTO_*` API codes).
 *
 * @see `packages/atproto-auth/src/plugin.ts` for the endpoints.
 */
import { authClient } from './auth-client';

/** What sign-up shows about the ATProto account it will link. */
export interface AtprotoPendingIdentity {
  readonly handle: string | null;
  readonly displayName: string | null;
  readonly emailHint: string | null;
}

/** The result of starting an authorization: a URL to leave for, or copy to show. */
export type AtprotoStartResult = { readonly url: string } | { readonly error: string };

/**
 * How the person names their account: by handle (`alice.bsky.social`), or by the server that hosts
 * it (`bsky.social`, a self-hosted PDS), which then shows its own account picker.
 */
export type AtprotoAccountInput = 'handle' | 'server';

/** The dedicated sign-in step. */
export const ATPROTO_SIGN_IN_PATH = '/sign-in/atproto';

/** Copy when the handle or server cannot be found, by input kind. */
const NOT_FOUND: Readonly<Record<AtprotoAccountInput, string>> = {
  handle: 'We couldn’t find that handle. Check the spelling and try again.',
  server: 'We couldn’t reach that server. Check the address and try again.',
};
const START_FAILED = 'We couldn’t reach your account’s server. Please try again.';

/** Messages for the `?error=` codes a failed round trip returns with. */
const RETURN_ERRORS: Readonly<Record<string, string>> = {
  atproto_denied: 'Sign-in was canceled on your server.',
  atproto_failed: 'We couldn’t finish signing you in. Please try again.',
  atproto_account_in_use: 'That account is already linked to another Docket account.',
  atproto_session_changed: 'You signed in as someone else before linking finished. Try again.',
  atproto_account_not_linked: 'No Docket account uses that account yet.',
};

/**
 * The `https` origin for a server address the person typed, or `null` when it is not one.
 *
 * @remarks
 * People type `bsky.social` or paste `https://pds.example.com/`. A bare host gets `https://`.
 * Plain `http` is refused: ATProto servers are only reachable over TLS.
 *
 * @param input - What the person typed.
 */
export function normalizeServerAddress(input: string): string | null {
  const trimmed = input.trim();
  if (trimmed === '') return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (url.protocol !== 'https:' || !url.hostname.includes('.')) return null;
    return url.origin;
  } catch {
    return null;
  }
}

/**
 * The sign-in step's address, carrying the page to return to.
 *
 * @param callbackURL - A safe same-origin return path, or `null` for the default.
 */
export function atprotoSignInHref(callbackURL: string | null): string {
  return callbackURL
    ? `${ATPROTO_SIGN_IN_PATH}?${new URLSearchParams({ callbackURL }).toString()}`
    : ATPROTO_SIGN_IN_PATH;
}

/**
 * The message for an `?error=` code from an ATProto round trip, or `null` for any other value.
 *
 * @param code - The `error` search parameter.
 */
export function atprotoReturnError(code: string | null): string | null {
  return code ? (RETURN_ERRORS[code] ?? null) : null;
}

/** The body both start endpoints take. `handle` also accepts a server origin. */
interface AtprotoStartBody {
  readonly handle: string;
  readonly callbackURL: string;
  readonly errorCallbackURL: string;
}

/** Start a sign-in or a link and resolve to the server's authorization URL. */
async function start(
  path: '/sign-in/atproto' | '/atproto/link',
  body: AtprotoStartBody,
  kind: AtprotoAccountInput,
): Promise<AtprotoStartResult> {
  try {
    const res = await authClient.$fetch<{ url: string }>(path, { method: 'POST', body });
    if (res.error) {
      const code = (res.error as { code?: unknown }).code;
      return { error: code === 'ATPROTO_ACCOUNT_NOT_FOUND' ? NOT_FOUND[kind] : START_FAILED };
    }
    return { url: res.data.url };
  } catch {
    return { error: START_FAILED };
  }
}

/**
 * Start signing in with an ATProto account. Failures return to the sign-in step.
 *
 * @param account - A handle, or a server origin from {@link normalizeServerAddress}.
 * @param kind - Which of the two `account` is, for the error copy.
 * @param callbackURL - Where to land after signing in.
 */
export function startAtprotoSignIn(
  account: string,
  kind: AtprotoAccountInput,
  callbackURL: string,
): Promise<AtprotoStartResult> {
  const errorCallbackURL = atprotoSignInHref(callbackURL);
  return start('/sign-in/atproto', { handle: account, callbackURL, errorCallbackURL }, kind);
}

/**
 * Start linking an ATProto account to the signed-in person.
 *
 * @param account - A handle, or a server origin from {@link normalizeServerAddress}.
 * @param kind - Which of the two `account` is, for the error copy.
 * @param returnPath - The page to come back to, with or without an error.
 */
export function startAtprotoLink(
  account: string,
  kind: AtprotoAccountInput,
  returnPath: string,
): Promise<AtprotoStartResult> {
  const body = { handle: account, callbackURL: returnPath, errorCallbackURL: returnPath };
  return start('/atproto/link', body, kind);
}

/** Read the ATProto account this browser is signing up with, or `null` when there is none. */
export async function fetchAtprotoPending(): Promise<AtprotoPendingIdentity | null> {
  try {
    const res = await authClient.$fetch<AtprotoPendingIdentity>('/atproto/pending', {
      method: 'GET',
    });
    return res.error ? null : res.data;
  } catch {
    return null;
  }
}

/**
 * Link the ATProto account this browser signed up with to the new account.
 *
 * @returns Whether the link succeeded. Sign-up never fails because of it: the person can link the
 * account later from Connected accounts.
 */
export async function claimAtprotoPending(): Promise<boolean> {
  try {
    const res = await authClient.$fetch('/atproto/claim', { method: 'POST', body: {} });
    return !res.error;
  } catch {
    return false;
  }
}
