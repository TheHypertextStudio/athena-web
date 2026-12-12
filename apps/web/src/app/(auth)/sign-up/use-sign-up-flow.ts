'use client';

/**
 * State and ceremony controller for {@link SignUpClient}, extracted to keep the view concise.
 */
import { useRedirectIfAuthenticated } from '@docket/ui/hooks';
import { useRouter } from 'next/navigation';
import { type RefObject, useEffect, useRef, useState } from 'react';

import {
  type AtprotoPendingIdentity,
  claimAtprotoPending,
  fetchAtprotoPending,
} from '@/lib/atproto-sign-in';
import { authClient, passkey, signIn } from '@/lib/auth-client';
import { userErrorMessage } from '@/lib/problem';

import { passkeyErrorMessage } from '../_lib/passkey-error';
import { isWebAuthnSupported } from '../_lib/webauthn';

const HOME_DESTINATION = '/today';
const SIGNUP_SESSION_ERROR = 'Your account was created. Please try again to finish signing in.';
const RATE_LIMIT_MESSAGE = 'Too many attempts. Please wait a minute and try again.';
const SIGNUP_CODE_UNAVAILABLE_MESSAGE =
  'We could not send your verification code. Please try again in a few moments.';

/** Active step inside the unified sign-up wizard. */
export type SignUpStep = 'collect' | 'verify' | 'passkey';

type SignupCodeResult =
  { readonly kind: 'sent' } | { readonly kind: 'rate-limited' } | { readonly kind: 'unavailable' };

async function fetchEvpNonce(): Promise<string | null> {
  try {
    const res = await authClient.$fetch<{ nonce?: string }>('/sign-up/evp-nonce', {
      method: 'POST',
      body: {},
    });
    if (res.error) return null;
    return typeof res.data.nonce === 'string' && res.data.nonce.length > 0 ? res.data.nonce : null;
  } catch {
    return null;
  }
}

async function verifyEvpSignup(
  name: string,
  email: string,
  token: string,
  nonce: string,
): Promise<string | null> {
  try {
    const res = await authClient.$fetch<{ intent?: string }>('/sign-up/verify-evp', {
      method: 'POST',
      body: { name, email, token, nonce },
    });
    if (res.error) return null;
    return typeof res.data.intent === 'string' && res.data.intent.length > 0
      ? res.data.intent
      : null;
  } catch {
    return null;
  }
}

async function requestSignupCode(name: string, email: string): Promise<SignupCodeResult> {
  const res = await authClient.$fetch('/sign-up/request-code', {
    method: 'POST',
    body: { name, email },
  });
  if (!res.error) return { kind: 'sent' };
  return res.error.status === 429 ? { kind: 'rate-limited' } : { kind: 'unavailable' };
}

async function verifySignupCode(
  email: string,
  code: string,
): Promise<{ intent: string } | { error: string }> {
  const res = await authClient.$fetch<{ intent: string }>('/sign-up/verify-code', {
    method: 'POST',
    body: { email, code },
  });
  if (res.error) {
    if (res.error.status === 429) return { error: RATE_LIMIT_MESSAGE };
    return { error: userErrorMessage(res.error, 'That code is invalid or has expired.') };
  }
  return { intent: res.data.intent };
}

/** Return value of {@link useSignUpFlow}. */
export interface SignUpFlowState {
  readonly step: SignUpStep;
  readonly name: string;
  readonly setName: (v: string) => void;
  readonly email: string;
  readonly setEmail: (v: string) => void;
  readonly code: string;
  readonly setCode: (v: string) => void;
  readonly evpNonce: string | null;
  readonly skippedEmailStep: boolean;
  /** The Bluesky account this sign-up will link, when it started from "Continue with Bluesky". */
  readonly atproto: AtprotoPendingIdentity | null;
  readonly error: string | null;
  readonly pending: boolean;
  readonly hydrated: boolean;
  readonly passkeySupported: boolean;
  readonly canSubmit: boolean;
  readonly evpTokenRef: RefObject<HTMLInputElement | null>;
  readonly goBack: (() => void) | undefined;
  readonly resetEmail: () => void;
  readonly handleFormSubmit: () => void;
}

interface SubmitCollectStepInput {
  name: string;
  email: string;
  evpToken: string;
  evpNonce: string | null;
}

async function submitCollectStep(
  params: SubmitCollectStepInput,
): Promise<
  { kind: 'evp'; intent: string } | { kind: 'verify' } | { kind: 'error'; notice: string }
> {
  const { name, email, evpToken, evpNonce } = params;
  if (evpToken.length > 0 && evpNonce) {
    const intent = await verifyEvpSignup(name, email, evpToken, evpNonce);
    if (intent) return { kind: 'evp', intent };
  }
  const result = await requestSignupCode(name, email);
  if (result.kind !== 'sent') {
    return {
      kind: 'error',
      notice: result.kind === 'rate-limited' ? RATE_LIMIT_MESSAGE : SIGNUP_CODE_UNAVAILABLE_MESSAGE,
    };
  }
  return { kind: 'verify' };
}

async function enrollSignUpPasskey(
  email: string,
  verifiedIntent: string,
  linkAtproto: boolean,
): Promise<string | null> {
  const { error: passkeyError } = await passkey.addPasskey({
    name: email,
    context: verifiedIntent,
  });
  if (passkeyError) {
    return passkeyErrorMessage(
      passkeyError,
      'We could not finish setting up your passkey. Please try again.',
    );
  }
  const { error: signInError } = await signIn.passkey();
  if (signInError) return passkeyErrorMessage(signInError, SIGNUP_SESSION_ERROR);
  // The account exists either way; a failed link can be redone from Connected accounts.
  if (linkAtproto) await claimAtprotoPending();
  return null;
}

interface ComputeCanSubmitInput {
  hydrated: boolean;
  passkeySupported: boolean;
  pending: boolean;
  step: SignUpStep;
  name: string;
  email: string;
  code: string;
  verifiedIntent: string | null;
}

function computeCanSubmit(p: ComputeCanSubmitInput): boolean {
  if (!p.hydrated || !p.passkeySupported || p.pending) return false;
  if (p.step === 'collect') return p.name.trim().length > 0 && p.email.trim().length > 0;
  if (p.step === 'verify') return p.code.trim().length > 0;
  return p.verifiedIntent !== null;
}

function useEvpNonce(
  hydrated: boolean,
  sessionPending: boolean,
  existingSession: unknown,
): string | null {
  const [evpNonce, setEvpNonce] = useState<string | null>(null);
  useEffect(() => {
    if (!hydrated || sessionPending || existingSession) return;
    let cancelled = false;
    void fetchEvpNonce().then((nonce) => {
      if (!cancelled && nonce) setEvpNonce(nonce);
    });
    return () => {
      cancelled = true;
    };
  }, [hydrated, sessionPending, existingSession]);
  return evpNonce;
}

interface SignUpSubmitContext {
  readonly step: SignUpStep;
  readonly name: string;
  readonly email: string;
  readonly code: string;
  readonly evpNonce: string | null;
  readonly evpToken: string;
  readonly verifiedIntent: string | null;
  readonly skippedEmailStep: boolean;
  readonly atproto: AtprotoPendingIdentity | null;
  readonly runPending: (action: () => Promise<void>, fallbackError: string) => Promise<void>;
  readonly setError: (message: string | null) => void;
  readonly setCode: (code: string) => void;
  readonly setVerifiedIntent: (intent: string | null) => void;
  readonly setSkippedEmailStep: (skipped: boolean) => void;
  readonly setStep: (step: SignUpStep) => void;
  readonly onComplete: (stepOffset: number) => void;
}

function dispatchSignUpSubmit(ctx: SignUpSubmitContext): void {
  if (ctx.step === 'collect') {
    void ctx.runPending(async () => {
      const res = await submitCollectStep({
        name: ctx.name.trim(),
        email: ctx.email.trim(),
        evpToken: ctx.evpToken,
        evpNonce: ctx.evpNonce,
      });
      if (res.kind === 'error') {
        ctx.setError(res.notice);
        return;
      }
      if (res.kind === 'evp') {
        ctx.setVerifiedIntent(res.intent);
        ctx.setSkippedEmailStep(true);
        ctx.setStep('passkey');
        return;
      }
      ctx.setCode('');
      ctx.setSkippedEmailStep(false);
      ctx.setStep('verify');
    }, SIGNUP_CODE_UNAVAILABLE_MESSAGE);
    return;
  }
  if (ctx.step === 'verify') {
    void ctx.runPending(async () => {
      const result = await verifySignupCode(ctx.email.trim(), ctx.code.trim());
      if ('error' in result) {
        ctx.setError(result.error);
        return;
      }
      ctx.setVerifiedIntent(result.intent);
      ctx.setStep('passkey');
    }, 'Could not verify your code. Please try again.');
    return;
  }
  if (!ctx.verifiedIntent) {
    ctx.setError('Please verify your email again to continue.');
    ctx.setStep('collect');
    return;
  }
  const intent = ctx.verifiedIntent;
  void ctx.runPending(async () => {
    const errMsg = await enrollSignUpPasskey(ctx.email.trim(), intent, ctx.atproto !== null);
    if (errMsg) {
      ctx.setError(errMsg);
      return;
    }
    ctx.onComplete(ctx.skippedEmailStep ? 2 : 3);
  }, 'Docket could not create your account. Try again.');
}

function useSignUpDraftState() {
  const [step, setStep] = useState<SignUpStep>('collect');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [verifiedIntent, setVerifiedIntent] = useState<string | null>(null);
  const [skippedEmailStep, setSkippedEmailStep] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  return {
    step,
    setStep,
    name,
    setName,
    email,
    setEmail,
    code,
    setCode,
    verifiedIntent,
    setVerifiedIntent,
    skippedEmailStep,
    setSkippedEmailStep,
    error,
    setError,
    pending,
    setPending,
  };
}

/** The draft fields the Bluesky prefill writes into. */
interface AtprotoPrefillTarget {
  readonly setName: (updater: (current: string) => string) => void;
  readonly setEmail: (updater: (current: string) => string) => void;
}

/**
 * Load the Bluesky account a `/sign-up?with=atproto` visit came from, and prefill from it.
 *
 * @remarks
 * Only fills empty fields, so nothing the person already typed is overwritten. The email is a
 * suggestion: Docket still sends its own code to prove the address.
 */
function useAtprotoPrefill(target: AtprotoPrefillTarget): AtprotoPendingIdentity | null {
  const [pending, setPending] = useState<AtprotoPendingIdentity | null>(null);
  const { setName, setEmail } = target;
  useEffect(() => {
    if (new URLSearchParams(window.location.search).get('with') !== 'atproto') return;
    let cancelled = false;
    void fetchAtprotoPending().then((identity) => {
      if (cancelled || !identity) return;
      setPending(identity);
      const name = identity.displayName ?? identity.handle;
      if (name) setName((current) => (current === '' ? name : current));
      const email = identity.emailHint;
      if (email) setEmail((current) => (current === '' ? email : current));
    });
    return () => {
      cancelled = true;
    };
  }, [setName, setEmail]);
  return pending;
}

/** Whether the page has hydrated, and whether this browser supports passkeys. */
interface HydratedWebAuthn {
  readonly hydrated: boolean;
  readonly passkeySupported: boolean;
}

/** Read WebAuthn support once the page hydrates (server render assumes support). */
function useHydratedWebAuthn(): HydratedWebAuthn {
  const [state, setState] = useState<HydratedWebAuthn>({ hydrated: false, passkeySupported: true });
  useEffect(() => {
    setState({ hydrated: true, passkeySupported: isWebAuthnSupported() });
  }, []);
  return state;
}

/** Encapsulates sign-up state, Chrome EVP detection, code verification, and passkey creation. */
export function useSignUpFlow(): SignUpFlowState {
  const router = useRouter();
  const s = useSignUpDraftState();
  const { hydrated, passkeySupported } = useHydratedWebAuthn();
  const evpTokenRef = useRef<HTMLInputElement>(null);
  const { data: existingSession, isPending: sessionPending } = authClient.useSession();
  const evpNonce = useEvpNonce(hydrated, sessionPending, existingSession);
  const atproto = useAtprotoPrefill(s);

  useRedirectIfAuthenticated(
    existingSession,
    sessionPending,
    (dest) => {
      router.push(dest);
    },
    HOME_DESTINATION,
  );
  async function runPending(action: () => Promise<void>, fallbackError: string): Promise<void> {
    s.setError(null);
    s.setPending(true);
    try {
      await action();
    } catch (caught) {
      s.setError(passkeyErrorMessage(caught, fallbackError));
    } finally {
      s.setPending(false);
    }
  }

  const goBack =
    s.step === 'verify'
      ? () => {
          s.setError(null);
          s.setStep('collect');
        }
      : s.step === 'passkey' && !s.pending
        ? () => {
            s.setError(null);
            s.setVerifiedIntent(null);
            s.setStep(s.skippedEmailStep ? 'collect' : 'verify');
          }
        : undefined;

  return {
    ...s,
    atproto,
    evpNonce,
    hydrated,
    passkeySupported,
    evpTokenRef,
    goBack,
    canSubmit: computeCanSubmit({
      hydrated,
      passkeySupported,
      pending: s.pending,
      step: s.step,
      name: s.name,
      email: s.email,
      code: s.code,
      verifiedIntent: s.verifiedIntent,
    }),
    resetEmail: () => {
      s.setError(null);
      s.setStep('collect');
    },
    handleFormSubmit: () => {
      dispatchSignUpSubmit({
        ...s,
        atproto,
        evpNonce,
        evpToken: evpTokenRef.current?.value.trim() ?? '',
        runPending,
        onComplete: (offset) => {
          router.push(`/onboarding?stepOffset=${String(offset)}`);
        },
      });
    },
  };
}
