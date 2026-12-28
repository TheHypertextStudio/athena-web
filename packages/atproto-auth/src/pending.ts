/**
 * `@docket/atproto-auth` — park a verified ATProto identity while the person finishes sign-up.
 *
 * @remarks
 * When an unknown DID signs in, most apps still need their own sign-up step: proving an email,
 * accepting terms, creating a passkey. The identity is parked under a random token for a short
 * time. The sign-up page reads it to prefill the form, and the step that creates the user consumes
 * it to link the DID. Consumption is single use, so a leaked token cannot be replayed after sign-up.
 */
import { randomBytes } from 'node:crypto';

import type { AtprotoIdentity } from './identity';
import type { VerificationAdapter } from './stores';

/** Identifier prefix for parked identities. Also the token prefix, so tokens are recognizable. */
export const PENDING_PREFIX = 'atproto-pending:';

/** How long a parked identity waits for sign-up to finish (30 minutes). */
export const PENDING_TTL_MS = 30 * 60 * 1000;

/** Stored verification value returned when consuming a pending ATProto request. */
export interface ConsumedVerificationValue {
  value: string;
}

/** The adapter subset consumption needs: Better Auth's atomic single-use read. */
export interface ConsumingVerificationAdapter extends VerificationAdapter {
  consumeVerificationValue(identifier: string): Promise<ConsumedVerificationValue | null>;
}

/** Whether a string has the shape of a pending-identity token. */
export function isPendingToken(token: string): boolean {
  return token.startsWith(PENDING_PREFIX) && token.length > PENDING_PREFIX.length + 20;
}

/**
 * Park an identity and return its token.
 *
 * @param adapter - Better Auth's verification storage.
 * @param identity - The verified identity from the callback.
 * @returns A token to carry through the app's sign-up.
 */
export async function parkIdentity(
  adapter: VerificationAdapter,
  identity: AtprotoIdentity,
): Promise<string> {
  const token = `${PENDING_PREFIX}${randomBytes(24).toString('base64url')}`;
  await adapter.createVerificationValue({
    identifier: token,
    value: JSON.stringify(identity),
    expiresAt: new Date(Date.now() + PENDING_TTL_MS),
  });
  return token;
}

/** Parse a stored identity, or `null` when the value is not one. */
function parseIdentity(value: string): AtprotoIdentity | null {
  try {
    const parsed = JSON.parse(value) as Partial<AtprotoIdentity>;
    return typeof parsed.did === 'string' && parsed.did.startsWith('did:')
      ? (parsed as AtprotoIdentity)
      : null;
  } catch {
    return null;
  }
}

/**
 * Read a parked identity without consuming it, for prefilling a form.
 *
 * @param adapter - Better Auth's verification storage.
 * @param token - The token from {@link parkIdentity}.
 * @returns The identity, or `null` when the token is unknown or expired.
 */
export async function peekParkedIdentity(
  adapter: VerificationAdapter,
  token: string,
): Promise<AtprotoIdentity | null> {
  if (!isPendingToken(token)) return null;
  const row = await adapter.findVerificationValue(token);
  if (!row || row.expiresAt.getTime() <= Date.now()) return null;
  return parseIdentity(row.value);
}

/**
 * Consume a parked identity exactly once.
 *
 * @param adapter - Better Auth's verification storage with atomic consume.
 * @param token - The token from {@link parkIdentity}.
 * @returns The identity, or `null` when the token is unknown, expired or already used.
 */
export async function consumeParkedIdentity(
  adapter: ConsumingVerificationAdapter,
  token: string,
): Promise<AtprotoIdentity | null> {
  if (!isPendingToken(token)) return null;
  const row = await adapter.consumeVerificationValue(token);
  return row ? parseIdentity(row.value) : null;
}
