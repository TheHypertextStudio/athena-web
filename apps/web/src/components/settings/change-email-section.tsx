'use client';

/**
 * `settings` — the change-email card for the Security tab.
 *
 * @remarks
 * Shows the account's current email and a form to request a change. Submitting calls
 * `authClient.changeEmail({ newEmail, callbackURL })` — a base Better Auth client method (no
 * plugin). The server (`packages/auth/src/auth-builder.ts`'s
 * `user.changeEmail.sendChangeEmailConfirmation`) sends a confirmation link to the CURRENT (old)
 * address, never the new one: confirming from the inbox being left is what stops an attacker who
 * merely knows the new address from silently redirecting the account's identity. This screen only
 * requests the change and reports "check your inbox" — the swap itself completes when the user
 * clicks that link, which redirects back here with `?email-changed=1` for the security page's
 * confirmation banner.
 */
import { Button, Input } from '@docket/ui/primitives';
import { SettingsGroup } from './settings-group';
import { SETTINGS_NODES } from './settings-capabilities';
import { type JSX, useId, useState } from 'react';

import { presentFailure } from '@/components/feedback';
import { changeEmail, useSession } from '@/lib/auth-client';
import { realEmail } from '@docket/identity-access/account-contract';

/** What the notice says when the request fails without a more specific reason. */
const REQUEST_FAILED = 'Could not request the email change.';

/** The change-email card: shows the current address and a request-change form. */
export function ChangeEmailSection(): JSX.Element {
  const { data: session } = useSession();
  const inputId = useId();
  const [newEmail, setNewEmail] = useState('');
  const [pending, setPending] = useState(false);
  const [sent, setSent] = useState(false);

  // An account created with an ATProto account may have no email yet: then this adds one, and the
  // link goes to the new address (Better Auth verifies an unverified account's new email directly).
  const currentEmail = realEmail(session?.user.email);
  const [sentTo, setSentTo] = useState('');

  async function requestChange(): Promise<void> {
    setPending(true);
    try {
      const callbackURL = `${window.location.pathname}?email-changed=1`;
      const result = await changeEmail({ newEmail, callbackURL });
      if (result.error) {
        presentFailure(result.error, REQUEST_FAILED);
        return;
      }
      setSent(true);
      setSentTo(newEmail.trim());
      setNewEmail('');
    } catch (caught) {
      presentFailure(caught, REQUEST_FAILED);
    } finally {
      setPending(false);
    }
  }

  return (
    <SettingsGroup capability={SETTINGS_NODES.profileEmail}>
      {sent ? (
        <p className="text-body-medium text-on-surface">
          Check <span className="text-label-large">{currentEmail ?? sentTo}</span> for a
          confirmation link.
        </p>
      ) : (
        <form
          className="flex flex-col gap-2 sm:flex-row sm:items-end"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (pending || newEmail.trim().length === 0) return;
            void requestChange();
          }}
        >
          <div className="flex flex-1 flex-col gap-2">
            <label htmlFor={inputId} className="text-on-surface text-label-large">
              {currentEmail ? 'New email' : 'Email'}
            </label>
            <Input
              id={inputId}
              type="email"
              required
              value={newEmail}
              autoComplete="email"
              placeholder="you@example.com"
              onChange={(event) => {
                setNewEmail(event.target.value);
              }}
            />
          </div>
          <Button type="submit" disabled={pending || newEmail.trim().length === 0}>
            {pending ? 'Sending…' : 'Send confirmation'}
          </Button>
        </form>
      )}
    </SettingsGroup>
  );
}
