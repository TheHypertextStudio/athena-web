/**
 * `lib/atproto-sign-in` — the browser side of signing in with, or linking, a Bluesky account.
 *
 * @remarks
 * Bluesky accounts use ATProto, which identifies an account by a handle the person types rather
 * than by a provider button alone. Every call here goes to the `@docket/atproto-auth` plugin under
 * `/api/auth`, the same origin as the rest of auth, so the session cookie flows as usual.
 *
 * Copy is owned here, never taken from the server: callers branch on the stable error codes the
 * plugin defines (`ATPROTO_ERROR_CODES` and its `ATPROTO_*` API codes).
 *
 * @see `packages/atproto-auth/src/plugin.ts` for the endpoints.
 */
import { authClient } from './auth-client';

/** What sign-up shows about the Bluesky account it will link. */
export interface AtprotoPendingIdentity {
  readonly handle: string | null;
  readonly displayName: string | null;
  readonly emailHint: string | null;
}

/** The result of starting an authorization: a URL to leave for, or copy to show. */
export type AtprotoStartResult = { readonly url: string } | { readonly error: string };

/** The fallback when a handle cannot be reached. */
const HANDLE_NOT_FOUND = 'We couldn’t find that handle. Check the spelling and try again.';
const START_FAILED = 'We couldn’t reach Bluesky. Please try again.';

/** Messages for the `?error=` codes a failed round trip returns with. */
const RETURN_ERRORS: Readonly<Record<string, string>> = {
  atproto_denied: 'Bluesky sign-in was canceled.',
  atproto_failed: 'We couldn’t finish signing in with Bluesky. Please try again.',
  atproto_account_in_use: 'That Bluesky account is already linked to another Docket account.',
  atproto_session_changed: 'You signed in as someone else before linking finished. Try again.',
  atproto_account_not_linked: 'No Docket account uses that Bluesky account yet.',
};

/**
 * The message for an `?error=` code from an ATProto round trip, or `null` for any other value.
 *
 * @param code - The `error` search parameter.
 */
export function atprotoReturnError(code: string | null): string | null {
  return code ? (RETURN_ERRORS[code] ?? null) : null;
}

/** The body both start endpoints take. */
interface AtprotoStartBody {
  readonly handle: string;
  readonly callbackURL: string;
  readonly errorCallbackURL: string;
}

/** Start a sign-in or a link and resolve to the server's authorization URL. */
async function start(
  path: '/sign-in/atproto' | '/atproto/link',
  body: AtprotoStartBody,
): Promise<AtprotoStartResult> {
  try {
    const res = await authClient.$fetch<{ url: string }>(path, { method: 'POST', body });
    if (res.error) {
      const code = (res.error as { code?: unknown }).code;
      return { error: code === 'ATPROTO_ACCOUNT_NOT_FOUND' ? HANDLE_NOT_FOUND : START_FAILED };
    }
    return { url: res.data.url };
  } catch {
    return { error: START_FAILED };
  }
}

/**
 * Start signing in with a Bluesky handle.
 *
 * @param handle - What the person typed.
 * @param callbackURL - Where to land after signing in.
 */
export function startAtprotoSignIn(
  handle: string,
  callbackURL: string,
): Promise<AtprotoStartResult> {
  return start('/sign-in/atproto', { handle, callbackURL, errorCallbackURL: '/sign-in' });
}

/**
 * Start linking a Bluesky account to the signed-in person.
 *
 * @param handle - What the person typed.
 * @param returnPath - The page to come back to, with or without an error.
 */
export function startAtprotoLink(handle: string, returnPath: string): Promise<AtprotoStartResult> {
  return start('/atproto/link', { handle, callbackURL: returnPath, errorCallbackURL: returnPath });
}

/** Read the Bluesky account this browser is signing up with, or `null` when there is none. */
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
 * Link the Bluesky account this browser signed up with to the new account.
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
