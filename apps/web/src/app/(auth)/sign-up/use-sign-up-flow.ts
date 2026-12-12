'use client';

/**
 * State and ceremony controller for {@link SignUpClient}, extracted to keep the view concise.
 */
import { useRedirectIfAuthenticated } from '@docket/ui/hooks';
import { useRouter } from 'next/navigation';
import { type RefObject, useEffect, useRef, useState } from 'react';

import {
  ATPROTO_SIGN_IN_PATH,
  type AtprotoPendingIdentity,
  fetchAtprotoPending,
  signUpWithAtproto,
} from '@/lib/atproto-sign-in';
import { authClient, passkey, signIn } from '@/lib/auth-client';
import { userErrorMessage } from '@/lib/problem';

import type { AuthErrorAction } from '../_components/auth-feedback';
import { passkeyErrorMessage } from '../_lib/passkey-error';
import { isWebAuthnSupported } from '../_lib/webauthn';

const HOME_DESTINATION = '/today';
const SIGNUP_SESSION_ERROR = 'Your account was created. Please try again to finish signing in.';
const RATE_LIMIT_MESSAGE = 'Too many attempts. Please wait a minute and try again.';
const SIGNUP_CODE_UNAVAILABLE_MESSAGE =
  'We could not send your verification code. Please try again in a few moments.';
const ATPROTO_EMAIL_IN_USE_MESSAGE =
  'This email already has a Docket account. Sign in to it, then add your ATProto account in Profile.';
const ATPROTO_RESTART_MESSAGE = 'Your ATProto sign-in expired. Sign in with ATProto again.';
const ATPROTO_SIGN_UP_FAILED = 'Docket could not create your account. Try again.';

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
  /** The ATProto account the new account will be, when sign-up started from the ATProto step. */
  readonly atproto: AtprotoPendingIdentity | null;
  readonly error: string | null;
  /** Where to go to resolve {@link error}, when it asks the person to do something elsewhere. */
  readonly errorAction: AuthErrorAction | null;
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

async function enrollSignUpPasskey(email: string, verifiedIntent: string): Promise<string | null> {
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
  return null;
}

/** A sign-up error, and where the person resolves it when that is somewhere else. */
interface SignUpFailure {
  readonly message: string;
  readonly action: AuthErrorAction | null;
}

/**
 * Create the account whose identity is the ATProto account this browser signed in with.
 *
 * @remarks
 * The DID signs the person in, so no passkey is required here; Security offers one later.
 */
async function finishAtprotoSignUp(name: string, intent: string): Promise<SignUpFailure | null> {
  const result = await signUpWithAtproto(name, intent);
  switch (result.kind) {
    case 'created':
      return null;
    case 'email-in-use':
      return {
        message: ATPROTO_EMAIL_IN_USE_MESSAGE,
        action: { href: '/sign-in?callbackURL=%2Fsettings%2Fprofile', label: 'Sign in' },
      };
    case 'restart':
      return {
        message: ATPROTO_RESTART_MESSAGE,
        action: { href: ATPROTO_SIGN_IN_PATH, label: 'Sign in with ATProto' },
      };
    default:
      return { message: ATPROTO_SIGN_UP_FAILED, action: null };
  }
}

interface ComputeCanSubmitInput {
  hydrated: boolean;
  passkeySupported: boolean;
  atproto: boolean;
  pending: boolean;
  step: SignUpStep;
  name: string;
  email: string;
  code: string;
  verifiedIntent: string | null;
}

function computeCanSubmit(p: ComputeCanSubmitInput): boolean {
  // An ATProto sign-up never creates a passkey, so it works where passkeys do not.
  if (!p.hydrated || (!p.passkeySupported && !p.atproto) || p.pending) return false;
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
  readonly setErrorAction: (action: AuthErrorAction | null) => void;
  readonly setCode: (code: string) => void;
  readonly setVerifiedIntent: (intent: string | null) => void;
  readonly setSkippedEmailStep: (skipped: boolean) => void;
  readonly setStep: (step: SignUpStep) => void;
  readonly onComplete: (stepOffset: number) => void;
}

/**
 * Finish an ATProto sign-up with a verified intent, or show why it cannot finish.
 *
 * @param ctx - The submit context.
 * @param intent - The verified-email intent.
 * @param stepsDone - Sign-up steps the person went through, which onboarding continues after.
 */
async function completeAtproto(
  ctx: SignUpSubmitContext,
  intent: string,
  stepsDone: number,
): Promise<void> {
  const failure = await finishAtprotoSignUp(ctx.name.trim(), intent);
  if (!failure) {
    ctx.onComplete(stepsDone);
    return;
  }
  // The intent is spent either way, so any retry starts again from the email.
  ctx.setStep('collect');
  ctx.setError(failure.message);
  ctx.setErrorAction(failure.action);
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
        ctx.setSkippedEmailStep(true);
        if (ctx.atproto) {
          await completeAtproto(ctx, res.intent, 1);
          return;
        }
        ctx.setVerifiedIntent(res.intent);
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
      if (ctx.atproto) {
        await completeAtproto(ctx, result.intent, 2);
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
    const errMsg = await enrollSignUpPasskey(ctx.email.trim(), intent);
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
  const [errorAction, setErrorAction] = useState<AuthErrorAction | null>(null);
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
    errorAction,
    setErrorAction,
    pending,
    setPending,
  };
}

/** The draft fields the ATProto prefill writes into. */
interface AtprotoPrefillTarget {
  readonly setName: (updater: (current: string) => string) => void;
  readonly setEmail: (updater: (current: string) => string) => void;
}

/**
 * Load the ATProto account a `/sign-up?with=atproto` visit came from, and prefill from it.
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
    s.setErrorAction(null);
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
      atproto: atproto !== null,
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
