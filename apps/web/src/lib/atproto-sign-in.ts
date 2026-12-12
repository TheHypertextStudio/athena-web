/**
 * `lib/atproto-sign-in` — the browser side of signing in with an ATProto account, creating an
 * account whose identity is its DID, or giving an existing account its DID.
 *
 * @remarks
 * Bluesky and other ATProto apps share accounts that can live on any server, so the person names
 * theirs by handle or by server address, in one field, rather than by a provider button alone. Every call here goes to the `@docket/atproto-auth` plugin under
 * `/api/auth`, the same origin as the rest of auth, so the session cookie flows as usual.
 *
 * Copy is owned here, never taken from the server: callers branch on the stable error codes the
 * plugin defines (`ATPROTO_ERROR_CODES` and its `ATPROTO_*` API codes).
 *
 * @see `packages/atproto-auth/src/plugin.ts` for the endpoints.
 */
import { authClient } from './auth-client';

/** What sign-up shows about the ATProto account the new Docket account will be. */
export interface AtprotoPendingIdentity {
  readonly handle: string | null;
  readonly displayName: string | null;
  readonly emailHint: string | null;
}

/** The result of starting an authorization: a URL to leave for, or copy to show. */
export type AtprotoStartResult = { readonly url: string } | { readonly error: string };

/** The dedicated sign-in step. */
export const ATPROTO_SIGN_IN_PATH = '/sign-in/atproto';

/** The help article about ATProto accounts (apps/docs/guides/manage/atproto-accounts.mdx). */
export const ATPROTO_HELP_URL = 'https://clearthedocket.com/docs/guides/manage/atproto-accounts';

/** Copy when the value is neither a handle nor a reachable server. */
const NOT_FOUND = 'We couldn’t find that handle or server. Check it and try again.';
const START_FAILED = 'We couldn’t reach your account’s server. Please try again.';

/** Messages for the `?error=` codes a failed round trip returns with. */
const RETURN_ERRORS: Readonly<Record<string, string>> = {
  atproto_denied: 'Sign-in was canceled on your server.',
  atproto_failed: 'We couldn’t finish signing you in. Please try again.',
  atproto_account_in_use: 'That ATProto account already has its own Docket account.',
  atproto_identity_set: 'Your Docket account already uses a different ATProto account.',
  atproto_session_changed: 'You signed in as someone else before linking finished. Try again.',
  atproto_account_not_linked: 'No Docket account uses that ATProto account yet.',
};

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

/** The body both start endpoints take. `handle` also accepts a server address. */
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
      return { error: code === 'ATPROTO_ACCOUNT_NOT_FOUND' ? NOT_FOUND : START_FAILED };
    }
    return { url: res.data.url };
  } catch {
    return { error: START_FAILED };
  }
}

/**
 * Start signing in with an ATProto account. Failures return to the sign-in step.
 *
 * @param account - A handle or a server address, as typed.
 * @param callbackURL - Where to land after signing in.
 */
export function startAtprotoSignIn(
  account: string,
  callbackURL: string,
): Promise<AtprotoStartResult> {
  const errorCallbackURL = atprotoSignInHref(callbackURL);
  return start('/sign-in/atproto', { handle: account, callbackURL, errorCallbackURL });
}

/**
 * Start making an ATProto account the signed-in person's Docket identity.
 *
 * @param account - A handle or a server address, as typed.
 * @param returnPath - The page to come back to, with or without an error.
 */
export function startAtprotoLink(account: string, returnPath: string): Promise<AtprotoStartResult> {
  const body = { handle: account, callbackURL: returnPath, errorCallbackURL: returnPath };
  return start('/atproto/link', body);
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

/** How finishing an ATProto sign-up ended. */
export type AtprotoSignUpResult =
  | { readonly kind: 'created' }
  /** The parked identity expired or another account took the DID: start over at the ATProto step. */
  | { readonly kind: 'restart' }
  | { readonly kind: 'error' };

/** The stable code of a failed auth call, if it carries one. */
function errorCode(error: unknown): unknown {
  return (error as { code?: unknown }).code;
}

/**
 * Create the Docket account whose identity is the ATProto account this browser signed in with.
 *
 * @param name - The name the person chose.
 * @returns How it ended. On `created` the browser has a session. The account has no email yet.
 */
export async function signUpWithAtproto(name: string): Promise<AtprotoSignUpResult> {
  try {
    const res = await authClient.$fetch('/atproto/sign-up', { method: 'POST', body: { name } });
    if (!res.error) return { kind: 'created' };
    const code = errorCode(res.error);
    if (code === 'ATPROTO_PENDING_NOT_FOUND' || code === 'ATPROTO_ACCOUNT_IN_USE') {
      return { kind: 'restart' };
    }
    return { kind: 'error' };
  } catch {
    return { kind: 'error' };
  }
}

/** The query flag that tells Profile to attach the ATProto account this browser signed in with. */
export const ATPROTO_ADOPT_PARAM = 'atproto';

/** Where "Already have a Docket account?" sends someone: sign in, then attach on Profile. */
export const ATPROTO_ADOPT_SIGN_IN_HREF = `/sign-in?${new URLSearchParams({
  callbackURL: `/settings/profile?${ATPROTO_ADOPT_PARAM}=adopt`,
}).toString()}`;

/**
 * Make the ATProto account this browser signed in with the signed-in account's identity.
 *
 * @returns `null` on success (or when there was nothing to attach), else the `?error=` code that
 *   {@link atprotoReturnError} explains.
 */
export async function adoptAtprotoPending(): Promise<string | null> {
  try {
    const res = await authClient.$fetch('/atproto/pending/adopt', { method: 'POST', body: {} });
    if (!res.error) return null;
    const code = errorCode(res.error);
    if (code === 'ATPROTO_PENDING_NOT_FOUND') return null;
    if (code === 'ATPROTO_ACCOUNT_IN_USE') return 'atproto_account_in_use';
    if (code === 'ATPROTO_IDENTITY_SET') return 'atproto_identity_set';
    return 'atproto_failed';
  } catch {
    return 'atproto_failed';
  }
}
