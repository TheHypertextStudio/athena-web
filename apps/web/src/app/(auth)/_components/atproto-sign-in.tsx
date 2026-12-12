'use client';

/**
 * `(auth)/_components/atproto-sign-in` — "Continue with Bluesky", which asks for a handle first.
 *
 * @remarks
 * Every other provider is one button, because the provider is one company. Bluesky accounts can live
 * on any ATProto server, so Docket needs the person's handle to find theirs. The button keeps the
 * same shape as its neighbours and opens a single handle field in place; there is no second screen.
 *
 * Errors from a finished round trip come back as `?error=atproto_*` on `/sign-in` and are shown here,
 * beside the control that caused them.
 */
import { AtSign } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import { type JSX, useEffect, useState } from 'react';

import { AtprotoHandleForm } from '@/components/atproto-handle-form';
import { atprotoReturnError, startAtprotoSignIn } from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoSignIn}. */
export interface AtprotoSignInProps {
  /** Where a successful sign-in lands. */
  readonly callbackURL: string;
  /** Whether another provider's sign-in is already in flight. */
  readonly disabled: boolean;
  /** Called when this control starts or stops leaving the page. */
  readonly onPendingChange: (pending: boolean) => void;
}

/** The Bluesky sign-in control: a provider button that becomes a handle field. */
export function AtprotoSignIn({
  callbackURL,
  disabled,
  onPendingChange,
}: AtprotoSignInProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const [returnedError, setReturnedError] = useState<string | null>(null);

  useEffect(() => {
    const returned = atprotoReturnError(new URLSearchParams(window.location.search).get('error'));
    if (returned) {
      setReturnedError(returned);
      setOpen(true);
    }
  }, []);

  if (!open) {
    return (
      <Button
        type="button"
        size="lg"
        variant="secondary"
        className="relative"
        disabled={disabled}
        data-testid="oauth-sign-in-atproto"
        onClick={() => {
          setOpen(true);
        }}
      >
        <span className="absolute left-8 flex items-center justify-center" aria-hidden="true">
          <AtSign />
        </span>
        Continue with Bluesky
      </Button>
    );
  }

  return (
    <AtprotoHandleForm
      // Remount when a returned error arrives so the form starts from it.
      key={returnedError ?? 'fresh'}
      label="Sign in with Bluesky"
      start={(handle) => startAtprotoSignIn(handle, callbackURL)}
      initialError={returnedError}
      controlSize="xl"
      actionsClassName="flex flex-col"
      disabled={disabled}
      onPendingChange={onPendingChange}
    />
  );
}
