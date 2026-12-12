'use client';

/**
 * `settings` — gives an account without a DID its ATProto account, from the Username row of
 * Profile.
 *
 * @remarks
 * The ATProto account becomes the Docket account's identity: its handle is the username and its
 * server signs the person in. The field says only what to enter; the tooltip beside its label
 * explains ATProto accounts and links to the help article. A failed round trip returns to the page
 * it started from with `?error=atproto_*`; {@link useAtprotoLinkState} reads it and opens the form
 * with the message.
 */
import { cn } from '@docket/ui/lib/utils';
import { Button } from '@docket/ui/primitives';
import { type JSX, useCallback, useEffect, useState } from 'react';

import { AtprotoHandleForm } from '@/components/atproto-handle-form';
import { atprotoReturnError, startAtprotoLink } from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoLinkForm}. */
export interface AtprotoLinkFormProps {
  /** A message from an earlier attempt, shown under the field. */
  readonly initialError: string | null;
  /** Close the form without linking. */
  readonly onCancel: () => void;
  /** Classes for the wrapper. */
  readonly className?: string;
  /** The field's label; Profile edits its Username row in place. */
  readonly fieldLabel?: string;
}

/** Name the ATProto account by handle or server; the round trip returns to this page either way. */
export function AtprotoLinkForm({
  initialError,
  onCancel,
  className,
  fieldLabel,
}: AtprotoLinkFormProps): JSX.Element {
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      <AtprotoHandleForm
        label="Use your ATProto account"
        start={(account) => startAtprotoLink(account, window.location.pathname)}
        initialError={initialError}
        {...(fieldLabel === undefined ? {} : { fieldLabel })}
        controlSize="md"
        actionsClassName="flex justify-end gap-2"
        secondaryAction={
          <Button type="button" controlSize="md" variant="ghost" onClick={onCancel}>
            Cancel
          </Button>
        }
      />
    </div>
  );
}

/** Whether the ATProto link form is showing, and the error a returned link attempt carried. */
export interface AtprotoLinkState {
  readonly showing: boolean;
  readonly error: string | null;
  readonly open: () => void;
  readonly close: () => void;
  /** Open the form with a message, such as why attaching an account failed. */
  readonly fail: (message: string) => void;
}

/**
 * The ATProto link form's state. A failed link returns to its page with `?error=atproto_*`; the
 * form opens with that message, and the parameter is removed so a reload does not show it again.
 */
export function useAtprotoLinkState(): AtprotoLinkState {
  const [showing, setShowing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const url = new URL(window.location.href);
    const message = atprotoReturnError(url.searchParams.get('error'));
    if (!message) return;
    setError(message);
    setShowing(true);
    url.searchParams.delete('error');
    window.history.replaceState(window.history.state, '', url);
  }, []);

  const open = useCallback((): void => {
    setError(null);
    setShowing(true);
  }, []);
  const close = useCallback((): void => {
    setError(null);
    setShowing(false);
  }, []);

  const fail = useCallback((message: string): void => {
    setError(message);
    setShowing(true);
  }, []);

  return { showing, error, open, close, fail };
}
