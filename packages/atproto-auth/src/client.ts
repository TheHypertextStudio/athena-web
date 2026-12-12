/**
 * `@docket/atproto-auth` — the confidential OAuth client an app presents to ATProto servers.
 *
 * @remarks
 * ATProto OAuth identifies a client by the URL of its metadata document, so the metadata, the
 * public key set and the callback all live under the app's own auth mount. The app is a
 * confidential client: its backend holds an ES256 private key and signs token requests with
 * `private_key_jwt`. That is what earns the long-lived sessions ATProto allows confidential clients,
 * which a later "publish to your repo" feature will need. Sign-in alone only reads the identity.
 *
 * @see https://atproto.com/specs/oauth for the client metadata rules.
 */
import { JoseKey, NodeOAuthClient, requestLocalLock } from '@atproto/oauth-client-node';
import type { OAuthClientMetadataInput } from '@atproto/oauth-client-node';

import type { AtprotoClientStores } from './stores';

/** Path of the client metadata document under the auth mount. Its full URL is the `client_id`. */
export const CLIENT_METADATA_PATH = '/atproto/client-metadata.json';

/** Path of the public key set under the auth mount. */
export const JWKS_PATH = '/atproto/jwks.json';

/** Path of the OAuth redirect target under the auth mount. */
export const CALLBACK_PATH = '/atproto/callback';

/**
 * The scopes sign-in asks for.
 *
 * @remarks
 * `atproto` alone proves who the person is and grants no write access to their repository.
 * `account:email` asks to read the account's email, which the person may decline; the app must
 * treat that email as a hint, never as proof of inbox ownership, because any self-hosted server can
 * claim any address.
 */
export const DEFAULT_SCOPE = 'atproto account:email';

/** What the app tells ATProto servers about itself. */
export interface AtprotoClientIdentity {
  /** Public HTTPS URL of the Better Auth mount, e.g. `https://example.com/api/auth`. */
  readonly authBaseURL: string;
  /** The name a person sees on their server's consent screen. */
  readonly clientName: string;
  /** The app's home page. */
  readonly clientUri: string;
  /** Square logo shown on the consent screen. */
  readonly logoUri?: string | undefined;
  /** Terms of service URL. */
  readonly tosUri?: string | undefined;
  /** Privacy policy URL. */
  readonly policyUri?: string | undefined;
  /** Requested scopes; defaults to {@link DEFAULT_SCOPE}. */
  readonly scope?: string | undefined;
}

/** Join the auth mount and a plugin path without doubling or dropping a slash. */
export function authUrl(authBaseURL: string, path: string): string {
  return `${authBaseURL.replace(/\/+$/, '')}${path}`;
}

/**
 * Build the client metadata document.
 *
 * @param identity - How the app presents itself.
 * @returns The document served at {@link CLIENT_METADATA_PATH}.
 */
export function buildClientMetadata(identity: AtprotoClientIdentity): OAuthClientMetadataInput {
  const base = identity.authBaseURL;
  return {
    client_id: authUrl(base, CLIENT_METADATA_PATH),
    client_name: identity.clientName,
    client_uri: identity.clientUri,
    ...(identity.logoUri ? { logo_uri: identity.logoUri } : {}),
    ...(identity.tosUri ? { tos_uri: identity.tosUri } : {}),
    ...(identity.policyUri ? { policy_uri: identity.policyUri } : {}),
    application_type: 'web',
    grant_types: ['authorization_code', 'refresh_token'],
    response_types: ['code'],
    redirect_uris: [authUrl(base, CALLBACK_PATH)],
    scope: identity.scope ?? DEFAULT_SCOPE,
    token_endpoint_auth_method: 'private_key_jwt',
    token_endpoint_auth_signing_alg: 'ES256',
    dpop_bound_access_tokens: true,
    jwks_uri: authUrl(base, JWKS_PATH),
  };
}

/** Parsed signing keys, cached per JWK string so each request does not re-import the key. */
const keyCache = new Map<string, Promise<JoseKey>>();

/**
 * Import the client's ES256 private key from a JWK string.
 *
 * @param privateJwk - A private EC P-256 JWK as JSON, including its `kid`.
 * @returns The imported key.
 * @throws When the JWK is malformed, lacks a `kid`, or is not a private key.
 */
export function importClientKey(privateJwk: string): Promise<JoseKey> {
  let pending = keyCache.get(privateJwk);
  if (!pending) {
    pending = JoseKey.fromJWK(privateJwk).then((key) => {
      if (!key.kid) throw new Error('The ATProto client key needs a "kid".');
      if (!key.isPrivate) throw new Error('The ATProto client key must be a private key.');
      return key;
    });
    pending.catch(() => keyCache.delete(privateJwk));
    keyCache.set(privateJwk, pending);
  }
  return pending;
}

/** Everything needed to construct a client for one request. */
export interface CreateClientInput {
  readonly identity: AtprotoClientIdentity;
  readonly privateJwk: string;
  readonly stores: AtprotoClientStores;
}

/**
 * Construct the OAuth client.
 *
 * @remarks
 * Built per request because its stores are bound to the request's database adapter. Construction
 * does no network work; handle, DID and server lookups happen inside `authorize` and `callback`.
 * The local lock is enough because sign-in never refreshes a token.
 *
 * @param input - Identity, key and stores.
 * @returns A ready client.
 */
export async function createAtprotoClient(input: CreateClientInput): Promise<NodeOAuthClient> {
  const key = await importClientKey(input.privateJwk);
  return new NodeOAuthClient({
    clientMetadata: buildClientMetadata(input.identity),
    keyset: [key],
    stateStore: input.stores.stateStore,
    sessionStore: input.stores.sessionStore,
    requestLock: requestLocalLock,
  });
}
