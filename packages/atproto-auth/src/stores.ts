/**
 * `@docket/atproto-auth` — the OAuth client's state and session stores, kept in Better Auth's own
 * `verification` table.
 *
 * @remarks
 * Sign-in needs two short-lived records: the authorization state (PKCE verifier, DPoP key, the
 * app's own return-to data) between the redirect out and the callback, and the token session for
 * the few seconds it takes to read the person's identity. Both already fit Better Auth's
 * `verification` rows (identifier, value, expiry), so an app adopting this plugin needs no new
 * table and no migration. Values hold a DPoP private key and tokens, so they are encrypted with the
 * Better Auth secret before they touch the database.
 *
 * @see {@link ./plugin.ts} for where the stores are created per request.
 */
import type { NodeSavedSession, NodeSavedState } from '@atproto/oauth-client-node';
import { symmetricDecrypt, symmetricEncrypt } from 'better-auth/crypto';

/** How long an authorization round trip may take before its state is discarded (10 minutes). */
export const STATE_TTL_MS = 10 * 60 * 1000;

/**
 * How long a token session is kept.
 *
 * @remarks
 * Sign-in reads the identity and then revokes the session, so this only bounds the window between
 * the token exchange and the revoke. A later feature that keeps write access would store sessions
 * somewhere durable instead.
 */
export const SESSION_TTL_MS = 10 * 60 * 1000;

/** Identifier prefix for authorization-state rows. */
export const STATE_PREFIX = 'atproto-oauth-state:';

/** Identifier prefix for token-session rows. */
export const SESSION_PREFIX = 'atproto-oauth-session:';

/** Payload passed when inserting a verification record. */
export interface VerificationValueInput {
  identifier: string;
  value: string;
  expiresAt: Date;
}

/** Stored verification record returned by lookup. */
export interface StoredVerificationValue {
  value: string;
  expiresAt: Date;
}

/** The subset of Better Auth's internal adapter the stores use. */
export interface VerificationAdapter {
  createVerificationValue(data: VerificationValueInput): Promise<unknown>;
  findVerificationValue(identifier: string): Promise<StoredVerificationValue | null>;
  deleteVerificationByIdentifier(identifier: string): Promise<void>;
}

/** A key-value store with the shape `@atproto/oauth-client-node` expects. */
export interface EncryptedStore<V> {
  get(key: string): Promise<V | undefined>;
  set(key: string, value: V): Promise<void>;
  del(key: string): Promise<void>;
}

/**
 * Build one encrypted store over the verification table.
 *
 * @param adapter - Better Auth's internal adapter for the current request.
 * @param secret - The Better Auth secret used to encrypt values at rest.
 * @param prefix - The identifier namespace for this store's rows.
 * @param ttlMs - How long a written row stays valid.
 * @returns A store that encrypts on write, decrypts on read and treats expired rows as absent.
 */
export function createEncryptedStore<V>(
  adapter: VerificationAdapter,
  secret: string,
  prefix: string,
  ttlMs: number,
): EncryptedStore<V> {
  return {
    async get(key) {
      const identifier = `${prefix}${key}`;
      const row = await adapter.findVerificationValue(identifier);
      if (!row) return undefined;
      if (row.expiresAt.getTime() <= Date.now()) {
        await adapter.deleteVerificationByIdentifier(identifier);
        return undefined;
      }
      const json = await symmetricDecrypt({ key: secret, data: row.value });
      return JSON.parse(json) as V;
    },
    async set(key, value) {
      const identifier = `${prefix}${key}`;
      // One row per key: a refresh or a retried exchange replaces the previous value.
      await adapter.deleteVerificationByIdentifier(identifier);
      await adapter.createVerificationValue({
        identifier,
        value: await symmetricEncrypt({ key: secret, data: JSON.stringify(value) }),
        expiresAt: new Date(Date.now() + ttlMs),
      });
    },
    async del(key) {
      await adapter.deleteVerificationByIdentifier(`${prefix}${key}`);
    },
  };
}

/** The state and session stores one OAuth client needs. */
export interface AtprotoClientStores {
  readonly stateStore: EncryptedStore<NodeSavedState>;
  readonly sessionStore: EncryptedStore<NodeSavedSession>;
}

/**
 * Build both stores for one request.
 *
 * @param adapter - Better Auth's internal adapter for the current request.
 * @param secret - The Better Auth secret.
 * @returns The state store and the session store.
 */
export function createClientStores(
  adapter: VerificationAdapter,
  secret: string,
): AtprotoClientStores {
  return {
    stateStore: createEncryptedStore<NodeSavedState>(adapter, secret, STATE_PREFIX, STATE_TTL_MS),
    sessionStore: createEncryptedStore<NodeSavedSession>(
      adapter,
      secret,
      SESSION_PREFIX,
      SESSION_TTL_MS,
    ),
  };
}
