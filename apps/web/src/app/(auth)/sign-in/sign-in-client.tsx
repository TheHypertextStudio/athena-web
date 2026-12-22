'use client';

import type { InvitationIntroductionOut } from '@docket/identity-access/member-contract';
import { useRedirectIfAuthenticated } from '@docket/ui/hooks';
import { Button } from '@docket/ui/primitives';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  type JSX,
  type ReactNode,
  type RefObject,
  useCallback,
  useEffect,
  useRef,
  useState,
} from 'react';

import {
  askForNewInvitation,
  closedInvitationHeadline,
  invitationHeadline,
} from '@/components/invitations/invitation-copy';
import { InvitationMark } from '@/components/invitations/invitation-mark';
import { invitationReturnPath, withReturnPath } from '@/lib/auth-navigation';
import { api } from '@/lib/api';
import { authClient } from '@/lib/auth-client';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import { usePublicConfig } from '@/lib/public-config';

import { AuthError, Spinner } from '../_components/auth-feedback';
import { DemoLinkSignIn } from './demo-link-sign-in';
import { AuthShell } from '../_components/auth-shell';
import { OAuthSignIn } from '../_components/oauth-sign-in';
import { passkeyErrorMessage } from '../_lib/passkey-error';
import {
  isConditionalMediationSupported,
  isWebAuthnSupported,
  signalPasskeyOutcome,
} from '../_lib/webauthn';

/**
 * Keep the fetched server RP available to optional cleanup after a long-lived ceremony.
 *
 * @remarks
 * Updating this ref never delays or rearms authentication while public config loads.
 * @returns The latest fetched RP ID, or null when unavailable.
 */
function usePasskeyPruningRpId(): RefObject<string | null> {
  const { data: publicConfig } = usePublicConfig();
  const rpIdRef = useRef<string | null>(publicConfig?.passkeyRpId ?? null);
  useEffect(() => {
    rpIdRef.current = publicConfig?.passkeyRpId ?? null;
  }, [publicConfig?.passkeyRpId]);
  return rpIdRef;
}

/** The Hub cockpit a returning user lands in once signed in. */
const HOME_DESTINATION = '/today';

/** Where a signed-in user with no organization is routed instead of the cockpit. */
const ONBOARDING_DESTINATION = '/onboarding';

/** How many times to retry the first authenticated read after Better Auth reports success. */
const SESSION_SETTLE_ATTEMPTS = 4;

/** Delay between session-cookie read attempts after a passkey ceremony succeeds. */
const SESSION_SETTLE_DELAY_MS = 125;

const SESSION_COOKIE_ERROR = 'We could not finish signing you in. Please try again.';

/**
 * The full same-origin URL to resume an in-flight MCP/OAuth authorization, or `null`.
 *
 * @remarks
 * Better Auth's `oauthProvider` plugin redirects an unauthenticated visitor here directly from
 * its own `/api/auth/oauth2/authorize` endpoint (see `loginPage` in `packages/auth`) - and does
 * so by appending the *original* OAuth request's raw query string verbatim (`response_type`,
 * `client_id`, `redirect_uri`, `scope`, `state`, …), not our `?callbackURL=` convention. That
 * plugin also arms a signed cookie meant to auto-resume the flow server-side once a new session
 * cookie appears - but that mechanism only fires on a real top-level navigation, and our sign-in
 * ceremony completes via `fetch()` (`authClient.signIn.passkey()`), which never moves the address
 * bar. Left alone, the ceremony "succeeds" from the browser's perspective while the OAuth request
 * it was answering is silently abandoned, and the user lands wherever `routeAfterSignIn` would
 * otherwise send them.
 *
 * Detecting Better Auth's own `response_type`/`client_id` params and replaying the exact same
 * query against the *same authorize endpoint*, now with a valid session, sidesteps that gap
 * entirely: Better Auth's server-side handler re-runs for real and issues its own correct
 * redirect to the consent screen (`/oauth/authorize?consent_code=…`).
 */
function oidcAuthorizeResumeUrl(): string | null {
  if (typeof window === 'undefined') return null;
  const params = new URLSearchParams(window.location.search);
  if (!params.has('response_type') || !params.has('client_id')) return null;
  return `${window.location.origin}/api/auth/oauth2/authorize${window.location.search}`;
}

/**
 * Navigate to `destination`. A `/api/auth/...` target is Better Auth's server handler, not a
 * Next.js route - it needs a real page load (not client-side routing) so the fresh session
 * cookie is actually sent and `authorize()` re-runs for real.
 */
function navigateAfterSignIn(router: ReturnType<typeof useRouter>, destination: string): void {
  if (destination.includes('/api/auth/')) {
    window.location.href = destination;
    return;
  }
  router.push(destination);
}

type OrgsResponse = Awaited<ReturnType<typeof fetchAllOrganizations>>;

/** Wait briefly for the browser/proxy cookie path to settle. */
function delay(ms: number): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, ms);
  });
}

/**
 * Load orgs after sign-in, tolerating a short-lived missing-session read.
 *
 * @param isMounted - Checked between retries so an abandoned caller (the component unmounted
 * mid-loop) stops issuing further reads instead of continuing to poll on a bare `setTimeout`
 * long after whoever asked for the result is gone. Without this, a retry loop still in flight
 * when its component unmounts keeps calling `api.v1.orgs.$get()` on its own schedule with no way
 * for the caller to observe or cancel it — in tests, that is a shared mock a *later* test has
 * since reset, so the stray call lands as an unexplained invocation against that other test's
 * fresh mock; in the running app it is simply wasted network traffic for a screen no one can see.
 */
async function loadOrgsAfterSignIn(isMounted: () => boolean): Promise<OrgsResponse> {
  let lastResponse: OrgsResponse | null = null;
  for (let attempt = 0; attempt < SESSION_SETTLE_ATTEMPTS; attempt += 1) {
    const response = await fetchAllOrganizations(api);
    if (response.status !== 401) return response;
    lastResponse = response;
    if (attempt < SESSION_SETTLE_ATTEMPTS - 1) {
      await delay(SESSION_SETTLE_DELAY_MS);
      if (!isMounted()) return response;
    }
  }
  return lastResponse ?? fetchAllOrganizations(api);
}

/** Keep sign-in choices separate from the ceremony and routing lifecycle. */
function SignInMethods({
  demoMode,
  onSignedIn,
  canSubmit,
  pending,
  onPasskey,
}: {
  readonly demoMode: boolean;
  readonly onSignedIn: () => Promise<void>;
  readonly canSubmit: boolean;
  readonly pending: boolean;
  readonly onPasskey: () => void;
}): JSX.Element {
  return (
    <>
      {demoMode ? (
        <DemoLinkSignIn onSignedIn={onSignedIn} />
      ) : (
        <Button type="button" size="lg" disabled={!canSubmit} onClick={onPasskey}>
          {pending ? (
            <>
              <Spinner />
              Waiting for your passkey…
            </>
          ) : (
            'Sign in with a passkey'
          )}
        </Button>
      )}
      {!demoMode && <OAuthSignIn />}
    </>
  );
}

/** Props for {@link SignUpPrompt}. */
interface SignUpPromptProps {
  readonly returnPath: string | null;
}

/** The way to account creation, which keeps the page this person was headed to. */
function SignUpPrompt({ returnPath }: SignUpPromptProps): JSX.Element {
  return (
    <>
      New to Docket?{' '}
      <Link
        href={withReturnPath('/sign-up', returnPath)}
        className="text-primary font-emphasis underline-offset-4 hover:underline"
      >
        Create an account
      </Link>
    </>
  );
}

/** What the top of the sign-in screen says. */
interface SignInIntro {
  readonly title: string;
  readonly description?: string;
  readonly mark?: ReactNode;
  readonly footer?: ReactNode;
}

/** Introduce the invitation someone followed here, or plain sign-in without one. */
function signInIntro(
  invitation: InvitationIntroductionOut | null,
  returnPath: string | null,
): SignInIntro {
  const footer = <SignUpPrompt returnPath={returnPath} />;
  if (invitation === null) {
    const invited = invitationReturnPath(returnPath) !== null;
    return { title: invited ? 'Sign in to accept your invitation' : 'Sign in', footer };
  }
  const mark = <InvitationMark invitation={invitation} />;
  const closed = closedInvitationHeadline(invitation);
  // Creating an account is one of the two buttons here, so the footer does not repeat it.
  if (closed === null) return { title: invitationHeadline(invitation), mark };
  return {
    title: closed,
    description:
      invitation.status === 'accepted'
        ? 'If you used it, sign in to open the workspace.'
        : askForNewInvitation(invitation),
    mark,
    footer,
  };
}

/** Props for {@link JoinWithNewAccount}. */
interface JoinWithNewAccountProps {
  readonly invitation: InvitationIntroductionOut | null;
  readonly returnPath: string | null;
}

/** Account creation as a full choice beside signing in, for someone invited who may be new. */
function JoinWithNewAccount({
  invitation,
  returnPath,
}: JoinWithNewAccountProps): JSX.Element | null {
  if (invitation?.status !== 'pending') return null;
  return (
    <Button asChild size="lg" variant="secondary">
      <Link href={withReturnPath('/sign-up', returnPath)}>Create an account</Link>
    </Button>
  );
}

/** Props for {@link SignInClient}. */
export interface SignInClientProps {
  /** Whether this visit exchanges an operator-supplied demo link. */
  readonly demoMode?: boolean;
  /**
   * Where to go after signing in, already checked by the server to stay on this site.
   *
   * @remarks
   * A mid-session expiry (see `authentication-interlock.tsx`), a signed-out deep link and an
   * invitation all arrive here with one. `null` means the ordinary landing place.
   */
  readonly returnPath?: string | null;
  /** Who sent the invitation this visit returns to, or `null` when there is none to show. */
  readonly invitation?: InvitationIntroductionOut | null;
}

/**
 * The passwordless, passkey-first sign-in screen.
 *
 * @remarks
 * A Client Component. The primary action is "Sign in with a passkey", which runs a WebAuthn
 * authentication ceremony via `authClient.signIn.passkey()` — no email, no password. Beneath it,
 * {@link OAuthSignIn} offers whichever identity providers this deployment has actually configured
 * (none on the local stack, where the whole block is absent). Passkey-*first*, not passkey-only:
 * bringing an account you already have is a real way in, and it is the only one available on a
 * device with no passkey enrolled and no WebAuthn support. Where the
 * browser supports conditional mediation, a passkey autofill prompt is ALSO armed on mount
 * (`autoFill: true`) so saved passkeys surface in the browser's own UI; both paths converge on
 * {@link routeAfterSignIn}. On success it routes to {@link HOME_DESTINATION} (or
 * {@link ONBOARDING_DESTINATION} when the user belongs to no organization yet); the membership
 * lookup rides the freshly-set session cookie through the typed RPC client.
 *
 * Robustness:
 * - An already-authenticated browser is redirected away immediately (see the session-check effect)
 *   rather than rendering the form or arming a fresh passkey ceremony — this is also what stops a
 *   signed-in user from silently minting a redundant session every time they land on `/sign-in`.
 * - WebAuthn support is feature-detected; unsupported browsers see a clear message and the
 *   passkey button is disabled. {@link OAuthSignIn} then matters most: it is the way into an
 *   account from a browser or device that cannot do WebAuthn at all.
 * - The conditional-UI prompt is armed at most once and only when supported.
 * - Errors are surfaced in an assertive `role="alert"` region; a user-cancelled ceremony is
 *   treated as a no-op rather than an error.
 *
 * This is the client half of `/sign-in`; the route's `page.tsx` is a Server Component that already
 * redirected an authenticated visitor away before any of this reached the browser. The
 * `useRedirectIfAuthenticated` check below remains as the belt-and-braces guard for a session that
 * appears *after* mount — a second tab signing in, or a ceremony completing elsewhere — which no
 * server-render check can cover.
 *
 * @returns The sign-in screen.
 */
export function SignInClient({
  demoMode = false,
  returnPath = null,
  invitation = null,
}: SignInClientProps): JSX.Element {
  const router = useRouter();
  const invitationPath = invitationReturnPath(returnPath);
  const passkeyRpIdRef = usePasskeyPruningRpId();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [hydrated, setHydrated] = useState(false);
  const [passkeySupported, setPasskeySupported] = useState(true);
  const conditionalArmed = useRef(false);
  // A passkey ceremony and the org-lookup it triggers both cross real `await` gaps (WebAuthn
  // round trip, a retrying fetch), long enough for the component to have unmounted by the time
  // either resolves — most concretely between test cases, where a prior test's still-in-flight
  // chain can otherwise land a stray call against the next test's fresh mocks. Checked before any
  // state update or side-effecting call past an `await`.
  //
  // `isMounted()` reads the ref through a function call rather than inline, because TypeScript's
  // control-flow narrowing otherwise carries a `.current` read's truthiness across the `await`
  // that follows — treating a check *after* the await as if nothing could have run during it,
  // which is exactly the assumption the cleanup below breaks.
  const mountedRef = useRef(true);
  const isMounted = useCallback((): boolean => mountedRef.current, []);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const { data: existingSession, isPending: sessionPending } = authClient.useSession();

  /** Route into the cockpit, or onboarding when the user has no organization yet. */
  const routeAfterSignIn = useCallback(async (): Promise<void> => {
    // An in-flight MCP/OAuth authorization takes priority over the normal landing logic - it
    // must resume against Better Auth's own endpoint, not our org-membership routing below.
    const resumeUrl = oidcAuthorizeResumeUrl();
    if (resumeUrl) {
      window.location.href = resumeUrl;
      return;
    }
    if (!isMounted()) return;
    try {
      const res = await loadOrgsAfterSignIn(isMounted);
      if (!isMounted()) return;
      if (res.ok) {
        const { items } = await res.json();
        // An invited person already has a workspace waiting, so they skip creating one.
        if (items.length === 0 && invitationPath === null) {
          router.push(ONBOARDING_DESTINATION);
          return;
        }
        // Honor a safe return-to from a session-expiry redirect; otherwise land in the cockpit.
        router.push(returnPath ?? HOME_DESTINATION);
        return;
      }
      if (res.status === 401) {
        setError(SESSION_COOKIE_ERROR);
        return;
      }
      setError('We could not load your workspaces. Please try signing in again.');
    } catch {
      if (!isMounted()) return;
      setError('We could not load your workspaces. Please try signing in again.');
      return;
    }
  }, [router, returnPath, invitationPath]);

  /**
   * Run a passkey authentication ceremony and route on success.
   *
   * @param autoFill - When `true`, arm the browser's conditional-UI autofill prompt instead of
   * opening the modal picker; the promise resolves once the user selects a passkey.
   */
  const authenticate = useCallback(
    async (autoFill: boolean): Promise<void> => {
      if (!autoFill) setPending(true);
      setError(null);
      try {
        const result = await authClient.signIn.passkey({ autoFill, returnWebAuthnResponse: true });
        if (!isMounted()) return;
        const passkeyError = result.error;
        // Keep the browser's passkey list in step with Docket, even on the silent autofill path.
        signalPasskeyOutcome(result, passkeyRpIdRef.current);
        if (passkeyError) {
          // A user-cancelled or timed-out conditional prompt should not nag the user. For the
          // explicit button path a 5xx (e.g. the API/database is down) surfaces an outage-aware
          // message instead of a bare "please try again".
          if (!autoFill) {
            setError(
              passkeyErrorMessage(
                passkeyError,
                'Could not sign in with that passkey. Please try again.',
              ),
            );
          }
          return;
        }
        await routeAfterSignIn();
      } catch (caught) {
        if (!autoFill && isMounted()) {
          setError(passkeyErrorMessage(caught, 'Docket could not finish sign-in. Try again.'));
        }
      } finally {
        if (!autoFill && isMounted()) setPending(false);
      }
    },
    [routeAfterSignIn],
  );

  // An already-authenticated browser landing here (a stale bookmark, a tab left open, a
  // session-expiry redirect that resolved before this mounted) should never see the sign-in form
  // or have a fresh passkey ceremony triggered — redirect immediately. This is also what stops the
  // conditional-mediation autofill below from silently minting a redundant session every time a
  // signed-in user's browser happens to land on `/sign-in`.
  //
  // `useRedirectIfAuthenticated` checks exactly once, not for the component's whole lifetime —
  // `useSession()` also reports the session this very page's own passkey ceremony just minted, so
  // a live-for-the-lifetime effect would race `routeAfterSignIn`'s deliberate navigation with a
  // second, less-informed one.
  useRedirectIfAuthenticated(
    demoMode ? null : existingSession,
    sessionPending,
    (destination) => {
      navigateAfterSignIn(router, destination);
    },
    () => oidcAuthorizeResumeUrl() ?? returnPath ?? HOME_DESTINATION,
  );

  // After hydration, reflect real WebAuthn capability and, where supported, arm the
  // conditional-UI autofill prompt exactly once — only once we're sure there's no existing
  // session to redirect away with instead (see the effect above).
  useEffect(() => {
    setHydrated(true);
    const supported = isWebAuthnSupported();
    setPasskeySupported(supported);
    if (!supported) return;
    if (demoMode || sessionPending || existingSession) return;
    void (async () => {
      if (conditionalArmed.current) return;
      if (await isConditionalMediationSupported()) {
        conditionalArmed.current = true;
        void authenticate(true);
      }
    })();
  }, [authenticate, demoMode, existingSession, sessionPending]);

  const canSubmit = hydrated && passkeySupported && !pending;

  return (
    <AuthShell {...signInIntro(invitation, returnPath)}>
      <div className="flex flex-col gap-4">
        {/* A hidden field carries the webauthn autocomplete token so browsers that support
            conditional mediation can surface saved passkeys in their native autofill UI. */}
        <input
          type="text"
          name="passkey"
          autoComplete="username webauthn"
          aria-hidden="true"
          tabIndex={-1}
          className="sr-only"
          readOnly
          value=""
        />

        <AuthError message={error} />

        {!demoMode && !passkeySupported && hydrated ? (
          <p className="text-on-surface-variant text-body-medium" role="status">
            This browser does not support passkeys. Try a different browser or device to sign in.
          </p>
        ) : null}

        <SignInMethods
          demoMode={demoMode}
          onSignedIn={routeAfterSignIn}
          canSubmit={canSubmit}
          pending={pending}
          onPasskey={() => {
            void authenticate(false);
          }}
        />
        <JoinWithNewAccount invitation={invitation} returnPath={returnPath} />
      </div>

      <p className="text-on-surface-variant text-body-medium">
        Can&apos;t sign in?{' '}
        <Link
          href={withReturnPath('/recover', returnPath)}
          className="text-primary font-emphasis underline-offset-4 hover:underline"
        >
          Recover your account
        </Link>
      </p>
    </AuthShell>
  );
}
