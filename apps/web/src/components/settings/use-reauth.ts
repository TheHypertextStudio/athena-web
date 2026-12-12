'use client';

/**
 * `settings` — passkey re-authentication (step-up) hook.
 *
 * @remarks
 * High-risk actions (scheduling account deletion, regenerating recovery codes) require a *fresh*
 * session. Calling the returned function prompts the user to re-verify their passkey (Face ID /
 * Touch ID / security key), which mints a new session so the subsequent request passes the server's
 * `requireFreshSession` gate. Throws when the challenge is cancelled or fails, so callers can abort
 * the action and surface the reason.
 *
 * Passkey step-up is an in-page WebAuthn ceremony (no navigation). An account without a passkey
 * whose identity is an ATProto DID confirms through its own server instead, in a small window
 * ({@link confirmWithAtproto}), which also lets the action retry at once. Any other account with no
 * passkey (social sign-up) gets a clear message pointing to Settings → Security rather than an
 * opaque WebAuthn error.
 */
import { useCallback } from 'react';

import { api } from '@/lib/api';
import { confirmWithAtproto } from '@/lib/atproto-confirm';
import { signIn } from '@/lib/auth-client';
import { toUserFacingError } from '@/lib/problem';
import { unwrap } from '@/lib/query';

/** The actionable error a no-passkey user sees when a sensitive action needs step-up re-auth. */
const NO_PASSKEY_MESSAGE =
  'Add a passkey under Settings → Security to confirm sensitive changes like this.';

/** Returns a function that re-verifies the person (passkey, else ATProto), throwing on cancel/failure. */
export function useReauth(): () => Promise<void> {
  return useCallback(async () => {
    // A social-only account has no passkey to challenge — surface a fix, not a cryptic failure.
    const list = await unwrap(
      () => api.v1.me.passkeys.$get({ query: {} }),
      'Could not check your passkeys.',
    );
    if (list.items.length === 0) {
      const profile = await unwrap(
        () => api.v1.me.account.profile.$get(),
        'Could not check your account.',
      );
      if (profile.did) return confirmWithAtproto();
      throw toUserFacingError(undefined, NO_PASSKEY_MESSAGE);
    }
    const result = await signIn.passkey();
    if (result.error) {
      throw toUserFacingError(result.error, 'Re-authentication was cancelled.');
    }
  }, []);
}
