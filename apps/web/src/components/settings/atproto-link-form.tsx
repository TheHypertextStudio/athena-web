'use client';

/**
 * `settings` — links an ATProto account (Bluesky or any other server), from Connected accounts or
 * from the Username row of Profile.
 *
 * @remarks
 * A person has one ATProto account, because its handle is their username. Linking another one
 * replaces it, so when one is already linked the form says which username it replaces before the
 * person continues. A failed round trip returns to the page it started from with
 * `?error=atproto_*`; {@link useAtprotoLinkState} reads it and opens the form with the message.
 */
import { cn } from '@docket/ui/lib/utils';
import { Button, Text } from '@docket/ui/primitives';
import { type JSX, useCallback, useEffect, useState } from 'react';

import { AtprotoHandleForm } from '@/components/atproto-handle-form';
import { formatHandle } from '@/components/people/person-handle';
import { atprotoReturnError, startAtprotoLink } from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoLinkForm}. */
export interface AtprotoLinkFormProps {
  /** A message from an earlier attempt, shown under the field. */
  readonly initialError: string | null;
  /** Close the form without linking. */
  readonly onCancel: () => void;
  /**
   * The account a new link would replace: its handle, or `''` when it is linked but its handle no
   * longer verifies. Null when nothing is linked.
   */
  readonly replacing?: string | null;
  /** Classes for the wrapper; defaults to the inset a provider group's row uses. */
  readonly className?: string;
  /** The field's label; Profile edits its Username row in place. */
  readonly fieldLabel?: string;
  /** Whether to explain what the field takes. */
  readonly describe?: boolean;
}

/** What linking would replace, in words, or null when nothing would be. */
function replacementNote(replacing: string | null | undefined): string | null {
  if (replacing === null || replacing === undefined) return null;
  return replacing
    ? `This replaces ${formatHandle(replacing)} as your username.`
    : 'This replaces the ATProto account linked now.';
}

/** Link an ATProto account by handle or server; the link returns to this page either way. */
export function AtprotoLinkForm({
  initialError,
  onCancel,
  replacing,
  className = 'px-4 pb-4',
  fieldLabel,
  describe,
}: AtprotoLinkFormProps): JSX.Element {
  const note = replacementNote(replacing);
  return (
    <div className={cn('flex flex-col gap-3', className)}>
      {note ? (
        <Text as="p" token="body-medium">
          {note}
        </Text>
      ) : null}
      <AtprotoHandleForm
        label="Link an ATProto account"
        start={(account) => startAtprotoLink(account, window.location.pathname)}
        initialError={initialError}
        {...(fieldLabel === undefined ? {} : { fieldLabel })}
        {...(describe === undefined ? {} : { describe })}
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
