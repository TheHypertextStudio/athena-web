/**
 * `@docket/auth` — Better Auth option-assembly entrypoint and public helper barrel.
 *
 * @remarks
 * Re-exports the environment/dependency contracts, passkey guards, origin parsers, social provider
 * discovery, Google Workspace SSO helpers, and {@link buildAuthOptions} from focused submodules
 * under `./auth-builder/`.
 */
export { buildAuthOptions } from './auth-builder/build-auth-options';
export {
  adminGoogleSsoEnabled,
  canUseGoogleOAuth,
  isAdminOrigin,
  syncStaffOnGoogleCallback,
} from './auth-builder/google-sso';
export { parseTrustedOrigins } from './auth-builder/origins';
export { canRemovePasskey, LAST_PASSKEY_MESSAGE, resolvePasskeyUser } from './auth-builder/passkey';
export { configuredSocialProviders } from './auth-builder/social-providers';
export type { AuthDeps, AuthEnv, PasskeyUserAdapter, SocialProvider } from './auth-builder/types';
