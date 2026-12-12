/**
 * `@docket/atproto-auth` — sign in with an ATProto identity, for any Better Auth app.
 *
 * @remarks
 * Nothing in this package knows about Docket. It is written to move into the studio's shared
 * packages unchanged, so every Hypertext Studio app gets ATProto sign-in by mounting
 * {@link atprotoAuth} and deciding what an unknown identity means for its own sign-up.
 */
export {
  authUrl,
  buildClientMetadata,
  CALLBACK_PATH,
  CLIENT_METADATA_PATH,
  DEFAULT_SCOPE,
  importClientKey,
  JWKS_PATH,
  type AtprotoClientIdentity,
} from './client';
export {
  readIdentity,
  resolveVerifiedAccount,
  resolveVerifiedHandle,
  claimedHandle,
  serverHost,
  signInHost,
  type AtprotoIdentity,
  type FetchLike,
  type ResolvedAccount,
} from './identity';
export {
  consumeParkedIdentity,
  isPendingToken,
  parkIdentity,
  peekParkedIdentity,
  PENDING_PREFIX,
  PENDING_TTL_MS,
  type ConsumingVerificationAdapter,
} from './pending';
export {
  adoptDid,
  findUserByDid,
  hasNoEmail,
  NO_EMAIL_DOMAIN,
  noEmailAddress,
  type AdoptResult,
  type DidUser,
} from './accounts';
export {
  ATPROTO_ERROR_CODES,
  atprotoAuth,
  DID_FIELD,
  normalizeAccountInput,
  PENDING_COOKIE,
  serverAddressFallback,
  withErrorCode,
  type AtprotoAuthOptions,
  type AtprotoOAuthClientLike,
} from './plugin';
export { atprotoIdentityResolver, resolveAccounts } from './resolver';
export type { VerificationAdapter } from './stores';
