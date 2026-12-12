'use client';

/**
 * `settings` — gives an account without a DID its ATProto account, from the Username row of
 * Profile.
 *
 * @remarks
 * The ATProto account becomes the Docket account's identity: its handle is the username and its
 * server signs the person in. A DID is set once and never swapped, so the form says that before
 * the person continues. A failed round trip returns to the page it started from with
 * `?error=atproto_*`; {@link useAtprotoLinkState} reads it and opens the form with the message.
 */
import { cn } from '@docket/ui/lib/utils';
import { Button } from '@docket/ui/primitives';
import { type JSX, useCallback, useEffect, useState } from 'react';

import { ATPROTO_FIELD_DESCRIPTION, AtprotoHandleForm } from '@/components/atproto-handle-form';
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

/** What the field takes, and what adopting a DID means, said once before the person commits. */
const DESCRIPTION = `${ATPROTO_FIELD_DESCRIPTION} It becomes your Docket identity and can’t be changed later.`;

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
        description={DESCRIPTION}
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

  return { showing, error, open, close };
}
