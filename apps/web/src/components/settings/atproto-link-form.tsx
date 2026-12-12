'use client';

/**
 * `settings` — the handle field that links a Bluesky account from Connected accounts.
 *
 * @remarks
 * {@link ProviderGroup} shows this form in place when the person chooses **Add account** under
 * Bluesky. A failed round trip returns to this page with `?error=atproto_*`;
 * {@link ConnectedAccountsTab} reads it and passes the message in.
 */
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { AtprotoHandleForm } from '@/components/atproto-handle-form';
import { startAtprotoLink } from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoLinkForm}. */
export interface AtprotoLinkFormProps {
  /** A message from an earlier attempt, shown under the field. */
  readonly initialError: string | null;
  /** Close the form without linking. */
  readonly onCancel: () => void;
}

/** Link a Bluesky account by handle; the link returns to this page either way. */
export function AtprotoLinkForm({ initialError, onCancel }: AtprotoLinkFormProps): JSX.Element {
  return (
    <div className="px-4 pb-4">
      <AtprotoHandleForm
        label="Link a Bluesky account"
        start={(handle) => startAtprotoLink(handle, window.location.pathname)}
        initialError={initialError}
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
