/**
 * Sealed reply-key storage and runtime work-key selection for Lattice delegations.
 *
 * @module
 */
import type { RelayRuntimeRegistrationView } from '@lovelace-ai/compute';

import { sealCredential, unsealCredential } from '../../lib/credentials';
import type { StoredReplyKey } from './types';

/** Encrypt and serialize an ephemeral reply keypair for storage on a delegation row. */
export function storeReplyKey(key: StoredReplyKey): string {
  return sealCredential(JSON.stringify(key));
}

/** Decrypt and validate a stored ephemeral reply keypair from a delegation row. */
export function loadReplyKey(ciphertext: string): StoredReplyKey {
  const parsed = JSON.parse(unsealCredential(ciphertext)) as Partial<StoredReplyKey>;
  /* v8 ignore next -- @preserve defensive: a sealed reply key Docket wrote always has all three fields */
  if (
    typeof parsed.keyId !== 'string' ||
    typeof parsed.publicKey !== 'string' ||
    typeof parsed.privateKey !== 'string'
  ) {
    throw new Error('stored Lattice reply key is invalid');
  }
  return parsed as StoredReplyKey;
}

/** Select the first active, unrevoked runtime encryption key valid at `now`. */
export function usableWorkKey(
  runtime: RelayRuntimeRegistrationView,
  now: Date,
): RelayRuntimeRegistrationView['workKeys'][number] | null {
  return (
    runtime.workKeys.find((key) => {
      if (key.revokedAt) return false;
      const notBefore = new Date(key.notBefore).getTime();
      const notAfter = new Date(key.notAfter).getTime();
      return notBefore <= now.getTime() && now.getTime() < notAfter;
    }) ?? null
  );
}
