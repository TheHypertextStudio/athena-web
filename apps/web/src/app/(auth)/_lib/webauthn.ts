/**
 * `(auth)/_lib/webauthn` — product-app binding for the shared WebAuthn helpers.
 *
 * @remarks
 * The detection logic lives in `@docket/ui/lib/webauthn`, shared with the admin console so both
 * passkey-only clients classify browser capability identically. Optional stale-credential pruning
 * receives the current server's relying-party ID from the existing public-config query.
 */
import {
  signalCurrentPasskeyUser as signalUser,
  signalUnknownPasskey as signal,
  type PasskeyUserDetails,
} from '@docket/ui/lib/webauthn';

import { isPasskeyUnknownToServer } from './passkey-error';

export { isConditionalMediationSupported, isWebAuthnSupported } from '@docket/ui/lib/webauthn';

/**
 * Tell the platform authenticator to prune a credential the server no longer recognizes.
 *
 * @param credentialId - The base64url credential ID the rejected ceremony used.
 * @param rpId - The fetched public-config relying-party ID, or null when unavailable.
 * @see {@link file://../../../../../../packages/ui/src/lib/webauthn.ts} for the behavior.
 */
export async function signalUnknownPasskey(
  credentialId: string,
  rpId: string | null,
): Promise<void> {
  if (!rpId) return;
  await signal(credentialId, rpId);
}

/**
 * Refresh the name and email a password manager shows for the passkey just used.
 *
 * @param details - The assertion's user handle and the signed-in account's details.
 * @param rpId - The fetched public-config relying-party ID, or null when unavailable.
 */
export async function signalCurrentPasskeyUser(
  details: PasskeyUserDetails,
  rpId: string | null,
): Promise<void> {
  if (!rpId) return;
  await signalUser(details, rpId);
}

/** Basic account identity returned by a passkey sign-in response. */
export interface PasskeyCeremonyUser {
  readonly email: string;
  readonly name: string;
}

/** Payload attached to a successful passkey sign-in result. */
export interface PasskeyCeremonyData {
  readonly user?: PasskeyCeremonyUser;
}

/** Authenticator assertion payload carrying the optional user handle. */
export interface PasskeyAssertionResponse {
  readonly userHandle?: string;
}

/** Serialized WebAuthn credential response fields inspected by the Signal API. */
export interface PasskeyWebAuthnResponse {
  readonly id: string;
  readonly response: PasskeyAssertionResponse;
}

/** WebAuthn metadata envelope returned alongside a passkey ceremony result. */
export interface PasskeyWebAuthnEnvelope {
  readonly response: PasskeyWebAuthnResponse;
}

/** The parts of a passkey sign-in result that the Signal API needs. */
export interface PasskeyCeremonyResult {
  readonly error?: unknown;
  readonly data?: PasskeyCeremonyData | null;
  readonly webauthn?: PasskeyWebAuthnEnvelope;
}

/**
 * Keep the password manager's passkey list in step with Docket after a sign-in attempt.
 *
 * @remarks
 * A credential the server no longer holds (a deleted passkey) is pruned with
 * `signalUnknownCredential`, so it stops surfacing in the browser's own UI. A successful sign-in
 * refreshes the used passkey's name and email with `signalCurrentUserDetails`, so a renamed account
 * or changed email replaces the old details. Both are best-effort and never throw.
 *
 * @param result - The sign-in result, requested with `returnWebAuthnResponse: true`.
 * @param rpId - The fetched public-config relying-party ID, or null when unavailable.
 */
export function signalPasskeyOutcome(result: PasskeyCeremonyResult, rpId: string | null): void {
  const { webauthn } = result;
  if (result.error) {
    if (webauthn && isPasskeyUnknownToServer(result.error)) {
      void signalUnknownPasskey(webauthn.response.id, rpId);
    }
    return;
  }
  const user = result.data?.user;
  const userId = webauthn?.response.response.userHandle;
  if (!user || !userId) return;
  void signalCurrentPasskeyUser({ userId, name: user.email, displayName: user.name }, rpId);
}
