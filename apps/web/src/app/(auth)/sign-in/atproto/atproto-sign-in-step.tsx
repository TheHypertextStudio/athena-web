'use client';

/**
 * `/sign-in/atproto` — the client half: the handle-or-server form inside the auth shell.
 *
 * @remarks
 * A failed round trip returns here with `?error=atproto_*`, so the person lands back on the same
 * step with the explanation under the field and can try again, or go Back (beside Continue, as in
 * the sign-up wizard) to the other sign-in methods.
 */
import { AtSign, ChevronLeft } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import Link from 'next/link';
import { type JSX, useEffect, useState } from 'react';

import { AtprotoHandleForm } from '@/components/atproto-handle-form';
import { atprotoReturnError, startAtprotoSignIn } from '@/lib/atproto-sign-in';
import { safeSameOriginPath } from '@/lib/auth-navigation';

import { AuthShell } from '../../_components/auth-shell';

/** Where a successful sign-in lands when the visit names no return path. */
const RETURN_DESTINATION = '/open';

/** The return path and any error the URL carries, read once after hydration. */
interface StepParams {
  readonly callbackURL: string | null;
  readonly error: string | null;
}

/** Read `?callbackURL=` (same-origin only) and `?error=` from the address bar. */
function useStepParams(): StepParams | null {
  const [params, setParams] = useState<StepParams | null>(null);
  useEffect(() => {
    const search = new URLSearchParams(window.location.search);
    setParams({
      callbackURL: safeSameOriginPath(search.get('callbackURL')),
      error: atprotoReturnError(search.get('error')),
    });
  }, []);
  return params;
}

/** The ATProto sign-in step. */
export function AtprotoSignInStep(): JSX.Element {
  const params = useStepParams();
  const callbackURL = params?.callbackURL ?? null;
  const backHref = callbackURL
    ? `/sign-in?${new URLSearchParams({ callbackURL }).toString()}`
    : '/sign-in';

  return (
    <AuthShell
      title="Sign in with ATProto"
      description="Use your account from Bluesky or any other ATProto app. Your server asks you to approve Docket."
      mark={<AtSign className="size-4" />}
    >
      {params ? (
        <AtprotoHandleForm
          label="Sign in with ATProto"
          start={(account) => startAtprotoSignIn(account, callbackURL ?? RETURN_DESTINATION)}
          initialError={params.error}
          controlSize="xl"
          actionsClassName="flex gap-3"
          fillSubmit
          secondaryAction={
            <Button asChild variant="ghost" size="lg" className="gap-1.5">
              <Link href={backHref}>
                <ChevronLeft aria-hidden="true" className="size-4" />
                Back
              </Link>
            </Button>
          }
        />
      ) : null}
    </AuthShell>
  );
}
