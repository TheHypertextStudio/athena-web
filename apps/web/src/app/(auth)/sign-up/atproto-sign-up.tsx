'use client';

/**
 * `/sign-up?with=atproto` — create a Docket account from the ATProto account this browser just
 * signed in with.
 *
 * @remarks
 * The person's server has already proven who they are, so the only question left is the name
 * Docket should show. There is no email step and no passkey: they sign in through their server,
 * and add an email later when a feature needs one. Someone who already has a Docket account signs
 * in there instead, and Profile attaches the ATProto account on arrival.
 *
 * @see docs/engineering/specs/atproto-sign-in.md
 */
import { Button, Field, Input, Text } from '@docket/ui/primitives';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { type JSX, useEffect, useState } from 'react';

import { WizardShell } from '@/components/onboarding/wizard-shell';
import {
  ATPROTO_ADOPT_SIGN_IN_HREF,
  ATPROTO_SIGN_IN_PATH,
  type AtprotoPendingIdentity,
  fetchAtprotoPending,
  signUpWithAtproto,
} from '@/lib/atproto-sign-in';

import { AuthError, type AuthErrorAction, Spinner } from '../_components/auth-feedback';

/** Shown when the ATProto sign-in this page depends on is gone. */
const EXPIRED = 'Your ATProto sign-in expired. Sign in again to continue.';
/** Shown when creating the account failed for another reason. */
const FAILED = 'Docket couldn’t create your account. Try again.';
/** Where the expired message sends people. */
const RESTART: AuthErrorAction = { href: ATPROTO_SIGN_IN_PATH, label: 'Sign in with ATProto' };

/** The parked identity: loading, missing, or found. */
type PendingState = 'loading' | 'missing' | AtprotoPendingIdentity;

/** Read the ATProto account this browser signed in with, once. */
function usePendingIdentity(): PendingState {
  const [state, setState] = useState<PendingState>('loading');
  useEffect(() => {
    let cancelled = false;
    void fetchAtprotoPending().then((identity) => {
      if (!cancelled) setState(identity ?? 'missing');
    });
    return () => {
      cancelled = true;
    };
  }, []);
  return state;
}

/** The form's state and its submit action. */
interface AtprotoSignUpForm {
  readonly name: string;
  readonly setName: (name: string) => void;
  readonly pending: boolean;
  readonly error: string | null;
  readonly action: AuthErrorAction | null;
  readonly submit: () => void;
}

/** Name prefilled from the person's ATProto profile; submit creates the account. */
function useAtprotoSignUpForm(identity: PendingState): AtprotoSignUpForm {
  const router = useRouter();
  const [name, setName] = useState('');
  const [pending, setPending] = useState(false);
  const [failure, setFailure] = useState<'expired' | 'failed' | null>(null);

  useEffect(() => {
    if (typeof identity !== 'object') return;
    const suggested = identity.displayName ?? '';
    setName((current) => (current === '' ? suggested : current));
  }, [identity]);

  const expired = identity === 'missing' || failure === 'expired';
  return {
    name,
    setName,
    pending,
    error: expired ? EXPIRED : failure === 'failed' ? FAILED : null,
    action: expired ? RESTART : null,
    submit: () => {
      setPending(true);
      setFailure(null);
      void signUpWithAtproto(name.trim()).then((result) => {
        if (result.kind === 'created') {
          router.push('/onboarding?stepOffset=1');
          return;
        }
        setPending(false);
        setFailure(result.kind === 'restart' ? 'expired' : 'failed');
      });
    },
  };
}

/** The ATProto sign-up screen. */
export function AtprotoSignUp(): JSX.Element {
  const identity = usePendingIdentity();
  const form = useAtprotoSignUpForm(identity);
  const handle = typeof identity === 'object' ? identity.handle : null;
  const ready = typeof identity === 'object' && !form.pending && form.name.trim() !== '';

  return (
    <WizardShell
      stepKey="atproto"
      stepNumber={1}
      totalSteps={1}
      totalKnown={false}
      eyebrow="Get started"
      title="Create your account"
      subtitle={
        handle ? `You’ll sign in as @${handle}.` : 'You’ll sign in with your ATProto account.'
      }
      leftFooter={
        <Text as="p" token="body-medium" tone="muted">
          Already have a Docket account?{' '}
          <Link
            href={ATPROTO_ADOPT_SIGN_IN_HREF}
            className="text-primary text-label-large underline-offset-4 hover:underline"
          >
            Sign in
          </Link>
        </Text>
      }
      footer={
        <Button type="submit" form="atproto-signup-form" size="lg" disabled={!ready}>
          {form.pending ? (
            <>
              <Spinner />
              Creating account…
            </>
          ) : (
            'Create account'
          )}
        </Button>
      }
    >
      <form
        id="atproto-signup-form"
        className="flex max-w-md flex-col gap-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (ready) form.submit();
        }}
      >
        <Field label="Name">
          <Input
            type="text"
            autoComplete="name"
            required
            autoFocus
            value={form.name}
            onChange={(event) => {
              form.setName(event.target.value);
            }}
            placeholder="Ada Lovelace"
          />
        </Field>
        <AuthError message={form.error} action={form.action} />
      </form>
    </WizardShell>
  );
}
