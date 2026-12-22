'use client';

import type { InvitationIntroductionOut } from '@docket/identity-access/member-contract';
import { useFocusOnMount } from '@docket/ui/hooks';
import { Fingerprint } from '@docket/ui/icons';
import { Button, Input, Surface, Text } from '@docket/ui/primitives';
import Link from 'next/link';
import type { JSX, ReactNode } from 'react';

import { InvitationMark } from '@/components/invitations/invitation-mark';
import { WizardShell } from '@/components/onboarding/wizard-shell';
import { invitationReturnPath, withReturnPath } from '@/lib/auth-navigation';

import { AuthError, Spinner } from '../_components/auth-feedback';
import { type SignUpFlowState, type SignUpStep, useSignUpFlow } from './use-sign-up-flow';
import { VerifiedEmailField } from './verified-email-field';

/** What the top of one sign-up step says. */
interface StepHeading {
  readonly eyebrow: string;
  readonly title: string;
  readonly subtitle: string;
  readonly mark?: ReactNode;
}

/** The first step: the workspace being joined, or what Docket is for anyone else. */
function collectHeading(
  invitation: InvitationIntroductionOut | null,
  returnPath: string | null,
): StepHeading {
  const eyebrow = 'Get started';
  // A closed link has nothing to join, so its holder signs up like anyone else.
  if (invitation?.status === 'pending') {
    const { invitedBy, organizationName } = invitation;
    const inviter = invitedBy === null ? '' : `${invitedBy.displayName} invited you. `;
    return {
      eyebrow,
      title: `Join ${organizationName}`,
      subtitle: `${inviter}Create your Docket account to join.`,
      mark: <InvitationMark invitation={invitation} />,
    };
  }
  const invited = invitation === null && invitationReturnPath(returnPath) !== null;
  return {
    eyebrow,
    title: 'Create your account',
    subtitle: invited
      ? 'Sign up with your email to accept your invitation.'
      : 'Docket brings your tasks, calendar, and daily plan into one place. Sign up with your email — no password needed.',
  };
}

/** The steps after the email, which read the same for everyone. */
function laterHeading(step: Exclude<SignUpStep, 'collect'>, email: string): StepHeading {
  if (step === 'verify') {
    return {
      eyebrow: 'Email verification',
      title: 'Check your email',
      subtitle: `We emailed a 6-digit code to ${email.trim()}. Enter it to verify your address.`,
    };
  }
  return {
    eyebrow: 'Secure your account',
    title: 'Create a passkey',
    subtitle:
      'Docket uses passkeys instead of passwords. Save one on this device with Touch ID, Face ID, or your device PIN.',
  };
}

function submitLabel(step: SignUpStep, pending: boolean): string {
  if (step === 'collect') return pending ? 'Continuing…' : 'Continue with email';
  if (step === 'verify') return pending ? 'Verifying…' : 'Verify code';
  return pending ? 'Creating passkey…' : 'Create passkey';
}

interface SignUpStepFieldsProps {
  readonly flow: SignUpFlowState;
}

function SignUpStepFields({ flow }: SignUpStepFieldsProps): JSX.Element {
  // Sending the code replaces the email form, so the code field takes the focus it leaves behind.
  const codeRef = useFocusOnMount<HTMLInputElement>();
  if (flow.step === 'collect') {
    return (
      <>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="name" className="text-on-surface text-label-large">
            Name
          </label>
          <Input
            id="name"
            type="text"
            autoComplete="name"
            required
            value={flow.name}
            onChange={(e) => {
              flow.setName(e.target.value);
            }}
            placeholder="Ada Lovelace"
          />
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="email" className="text-on-surface text-label-large">
            Email
          </label>
          <Input
            id="email"
            type="email"
            autoComplete="email"
            required
            value={flow.email}
            onChange={(e) => {
              flow.setEmail(e.target.value);
            }}
            placeholder="you@example.com"
          />
        </div>
      </>
    );
  }
  if (flow.step === 'verify') {
    return (
      <div className="flex flex-col gap-3">
        <div className="flex flex-col gap-1.5">
          <label htmlFor="code" className="text-on-surface text-label-large">
            Verification code
          </label>
          <Input
            ref={codeRef}
            id="code"
            type="text"
            inputMode="numeric"
            autoComplete="one-time-code"
            required
            value={flow.code}
            onChange={(e) => {
              flow.setCode(e.target.value);
            }}
            placeholder="123456"
          />
        </div>
        <Button
          type="button"
          variant="ghost"
          size="lg"
          className="self-start"
          onClick={flow.resetEmail}
        >
          Use a different email
        </Button>
      </div>
    );
  }
  return (
    <>
      {flow.skippedEmailStep ? <VerifiedEmailField email={flow.email.trim()} /> : null}
      <Surface
        tone="card"
        shape="large"
        pad="roomy"
        className="flex max-w-lg flex-col items-center gap-4 p-8 text-center"
      >
        <div className="bg-primary-container text-on-primary-container flex size-14 items-center justify-center rounded-full">
          <Fingerprint aria-hidden="true" className="size-7" />
        </div>
        <div className="space-y-1">
          <Text as="p" token="title-medium">
            {flow.pending ? 'Confirm on your device…' : 'Use Touch ID, Face ID, or your device PIN'}
          </Text>
          <Text as="p" token="body-medium" tone="muted">
            {flow.pending
              ? 'Follow your browser prompt to finish saving your passkey.'
              : 'Passkeys replace passwords and protect your account automatically.'}
          </Text>
        </div>
      </Surface>
    </>
  );
}

/** Props for {@link SignUpClient}. */
export interface SignUpClientProps {
  /** The page that sent this person here, already checked by the server to stay on this site. */
  readonly returnPath?: string | null;
  /** Who sent the invitation this visit returns to, or `null` when there is none to show. */
  readonly invitation?: InvitationIntroductionOut | null;
}

/**
 * The unified, full-bleed passwordless sign-up flow: email verification (Chrome EVP with 6-digit
 * code fallback) followed by dedicated passkey enrollment, flowing seamlessly into onboarding.
 */
export function SignUpClient({
  returnPath = null,
  invitation = null,
}: SignUpClientProps): JSX.Element {
  const flow = useSignUpFlow(returnPath);
  const heading =
    flow.step === 'collect'
      ? collectHeading(invitation, returnPath)
      : laterHeading(flow.step, flow.email);
  const currentStepNumber =
    flow.step === 'collect' ? 1 : flow.step === 'verify' ? 2 : flow.skippedEmailStep ? 2 : 3;

  return (
    <WizardShell
      stepKey={flow.step}
      stepNumber={currentStepNumber}
      totalSteps={currentStepNumber}
      totalKnown={false}
      {...heading}
      onBack={flow.goBack}
      leftFooter={
        flow.step === 'collect' ? (
          <Text as="p" token="body-medium" tone="muted">
            Already have an account?{' '}
            <Link
              href={withReturnPath('/sign-in', returnPath)}
              className="text-primary text-label-large underline-offset-4 hover:underline"
            >
              Sign in
            </Link>
          </Text>
        ) : undefined
      }
      footer={
        <Button type="submit" form="signup-form" size="lg" disabled={!flow.canSubmit}>
          {flow.pending ? (
            <>
              <Spinner />
              {submitLabel(flow.step, true)}
            </>
          ) : (
            submitLabel(flow.step, false)
          )}
        </Button>
      }
    >
      <form
        id="signup-form"
        className="flex max-w-md flex-col gap-5"
        noValidate
        onSubmit={(event) => {
          event.preventDefault();
          if (!flow.canSubmit) return;
          flow.handleFormSubmit();
        }}
      >
        {/* Chrome's Email Verification Protocol fills this on submit with a signed proof of the
            email, bound to the nonce. Without it, sign-up falls back to the emailed code. */}
        {flow.evpNonce ? (
          <input
            ref={flow.evpTokenRef}
            type="hidden"
            name="token"
            autoComplete="email-verification-token"
            nonce={flow.evpNonce}
          />
        ) : null}
        <SignUpStepFields flow={flow} />
        <AuthError message={flow.error} />
        {!flow.passkeySupported && flow.hydrated ? (
          <p className="text-on-surface-variant text-body-medium" role="status">
            This browser does not support passkeys. Try a different browser or device to create an
            account.
          </p>
        ) : null}
      </form>
    </WizardShell>
  );
}
