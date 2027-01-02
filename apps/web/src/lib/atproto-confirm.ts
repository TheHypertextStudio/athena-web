/**
 * `lib/atproto-confirm` — confirming a sensitive action through the person's own ATProto server,
 * for an account whose identity is a DID and that has no passkey.
 *
 * @remarks
 * Passkey step-up happens in the page. ATProto step-up needs the person's server, so it opens in a
 * small window: the server signs them in again (`prompt=login`), the `@docket/atproto-auth`
 * callback mints a fresh session for the same account, and the window lands on
 * {@link ATPROTO_CONFIRMED_PATH}, which reports back with `postMessage` and closes. The page that
 * asked can then retry the action at once. When the browser blocks the window, the whole page goes
 * to the server instead and comes back to where it was, ready to try again.
 *
 * Copy is owned here; the server's `?error=` codes only choose it.
 */
import { authClient } from './auth-client';
import { toUserFacingError } from './problem';

/** Where the confirm window lands, with or without `?error=`. */
export const ATPROTO_CONFIRMED_PATH = '/sign-in/atproto/confirmed';

/** The `postMessage` type the confirm window sends its opener. */
export const ATPROTO_CONFIRM_MESSAGE = 'docket:atproto-confirm';

/** What the confirm window reports: `error` is the `?error=` code, or `null` on success. */
export interface AtprotoConfirmMessage {
  readonly type: typeof ATPROTO_CONFIRM_MESSAGE;
  readonly error: string | null;
}

const START_FAILED = 'We couldn’t reach your account’s server. Please try again.';
const CANCELED = 'Confirmation was canceled.';

/** Messages for the codes a confirmation can come back with. */
const CONFIRM_ERRORS: Readonly<Record<string, string>> = {
  atproto_denied: 'Confirmation was canceled on your server.',
  atproto_wrong_account:
    'That’s a different ATProto account. Use the one this account signs in with.',
  atproto_session_changed: 'You signed in as someone else in the meantime. Try again.',
};
const CONFIRM_FAILED = 'We couldn’t verify your identity. Please try again.';

/** How often to check whether the person closed the window. */
const CLOSED_POLL_MS = 500;

/**
 * The copy for a confirmation's `?error=` code.
 *
 * @param code - The code the confirm window reported.
 */
export function atprotoConfirmError(code: string): string {
  return CONFIRM_ERRORS[code] ?? CONFIRM_FAILED;
}

/** Ask the server for the authorization URL that confirms the signed-in person. */
async function confirmURL(returnPath: string): Promise<string> {
  try {
    const res = await authClient.$fetch<{ url: string }>('/atproto/confirm', {
      method: 'POST',
      body: { callbackURL: returnPath, errorCallbackURL: returnPath },
    });
    if (!res.error) return res.data.url;
  } catch {
    // Fall through to the application-owned failure below.
  }
  throw toUserFacingError(undefined, START_FAILED);
}

/** Resolve when the window reports success; reject when it reports a failure or is closed. */
function awaitConfirmation(popup: Window): Promise<void> {
  return new Promise((resolve, reject) => {
    const finish = (error: Error | null): void => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(poll);
      if (error) reject(error);
      else resolve();
    };
    function onMessage(event: MessageEvent<unknown>): void {
      if (event.origin !== window.location.origin || event.source !== popup) return;
      const data = event.data as Partial<AtprotoConfirmMessage> | null;
      if (data?.type !== ATPROTO_CONFIRM_MESSAGE) return;
      finish(data.error ? toUserFacingError(undefined, atprotoConfirmError(data.error)) : null);
    }
    window.addEventListener('message', onMessage);
    const poll = window.setInterval(() => {
      if (popup.closed) finish(toUserFacingError(undefined, CANCELED));
    }, CLOSED_POLL_MS);
  });
}

/**
 * Confirm the signed-in person through their ATProto server, minting a fresh session.
 *
 * @throws A user-facing error when the server can't be reached, the person cancels, or a
 *   different account comes back.
 */
export async function confirmWithAtproto(): Promise<void> {
  // Open the window before this call's own await: browsers allow it only shortly after a click.
  const popup = window.open('', 'docket-atproto-confirm', 'popup,width=480,height=720');
  let url: string;
  try {
    url = await confirmURL(popup ? ATPROTO_CONFIRMED_PATH : currentPath());
  } catch (error) {
    popup?.close();
    throw error;
  }
  if (!popup) {
    // Blocked: confirm in this tab and come back here, fresh, to try again.
    window.location.assign(url);
    return new Promise<void>(() => undefined);
  }
  popup.location.href = url;
  return awaitConfirmation(popup);
}

/** The page the person is on, to return to after a full-page confirmation. */
function currentPath(): string {
  return `${window.location.pathname}${window.location.search}`;
}
