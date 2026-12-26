/**
 * `@docket/auth` — shared configuration types and adapter contracts for {@link buildAuthOptions}.
 */
import type { Mailer } from '@docket/mail';

import type { ResolveDemoSignIn } from '../demo-link';
import type { GoogleDirectoryPort } from '../google-directory';
import type { PasskeyMigrationDatabase, PasskeyMigrationWebAuthn } from '../passkey-migration';
import type { RestoreDatabase, RestoreWebAuthn } from '../restore-credential';

/** The external dependencies {@link buildAuthOptions} injects into email-sending auth flows. */
export interface AuthDeps {
  /** The mailer the sign-up verification and change-email flows send through. */
  readonly mailer: Mailer;
  /**
   * Non-production only: echo the sign-up code in the `/sign-up/request-code` response so e2e tests
   * can complete the flow without reading the capture mailer's outbox. Never set in production.
   */
  readonly devEchoSignupCode?: boolean;
  /**
   * Resolves Google Workspace group membership for operator SSO. Absent ⇒ the console's Google
   * sign-in grants nothing, which is the correct posture when no directory is reachable.
   */
  readonly googleDirectory?: GoogleDirectoryPort | undefined;
  /** Resolve an operator-supplied reviewer credential; absent disables demo sign-in. */
  readonly resolveDemoSignIn?: ResolveDemoSignIn | undefined;
  /** Test seam for deterministic Restore Credentials ceremonies. */
  readonly restoreWebAuthn?: RestoreWebAuthn | undefined;
  /** Test seam for Restore Credentials persistence faults; production uses the shared client. */
  readonly restoreDatabase?: RestoreDatabase | undefined;
  /** Test seam for deterministic old-RP migration assertions. */
  readonly migrationWebAuthn?: PasskeyMigrationWebAuthn | undefined;
  /** Test seam for old-RP migration persistence faults. */
  readonly migrationDatabase?: PasskeyMigrationDatabase | undefined;
}

/**
 * The subset of the validated server environment that {@link buildAuthOptions} reads to
 * decide which providers/plugins to mount.
 *
 * @remarks
 * A structural slice of `@docket/env/api`'s `ApiEnv` (not a re-export) so the builder is
 * a pure, testable function: tests pass crafted env objects to exercise both the
 * provider-present and provider-absent branches.
 */
export interface AuthEnv {
  readonly APP_MODE?: 'local' | 'test' | 'staging' | 'production' | undefined;
  readonly BETTER_AUTH_SECRET: string;
  readonly BETTER_AUTH_URL: string;
  readonly BETTER_AUTH_TRUSTED_ORIGINS?: string | undefined;
  readonly BETTER_AUTH_ALLOWED_HOSTS?: string | undefined;
  readonly BETTER_AUTH_COOKIE_DOMAIN?: string | undefined;
  readonly BETTER_AUTH_PASSKEY_RP_ID: string;
  readonly BETTER_AUTH_PASSKEY_LEGACY_RP_ID?: string | undefined;
  readonly BETTER_AUTH_PASSKEY_RP_NAME: string;
  readonly BETTER_AUTH_PASSKEY_NATIVE_ORIGINS?: string | undefined;
  readonly GOOGLE_CLIENT_ID?: string | undefined;
  readonly GOOGLE_CLIENT_SECRET?: string | undefined;
  readonly GOOGLE_OAUTH_PUBLIC?: boolean | undefined;
  readonly ADMIN_GOOGLE_SSO_ENABLED?: boolean | undefined;
  readonly ADMIN_GOOGLE_GROUP_ROLES?: string | undefined;
  readonly GOOGLE_WORKSPACE_DOMAIN?: string | undefined;
  readonly ADMIN_URL?: string | undefined;
  readonly GOOGLE_OAUTH_TEST_EMAILS?: string | undefined;
  readonly CONNECTORS_WITHHELD?: string | undefined;
  readonly GITHUB_APP_CLIENT_ID?: string | undefined;
  readonly GITHUB_APP_CLIENT_SECRET?: string | undefined;
  readonly LINEAR_CLIENT_ID?: string | undefined;
  readonly LINEAR_CLIENT_SECRET?: string | undefined;
  readonly NOTION_CLIENT_ID?: string | undefined;
  readonly NOTION_CLIENT_SECRET?: string | undefined;
  readonly DISCORD_CLIENT_ID?: string | undefined;
  readonly DISCORD_CLIENT_SECRET?: string | undefined;
  readonly APPLE_CLIENT_ID?: string | undefined;
  /** Native Docket bundle identifier accepted as an Apple ID-token audience. */
  readonly APPLE_APP_CLIENT_ID?: string | undefined;
  readonly APPLE_TEAM_ID?: string | undefined;
  readonly APPLE_KEY_ID?: string | undefined;
  readonly APPLE_PRIVATE_KEY?: string | undefined;
  readonly MICROSOFT_CLIENT_ID?: string | undefined;
  readonly MICROSOFT_CLIENT_SECRET?: string | undefined;
  readonly MICROSOFT_TENANT_ID?: string | undefined;
  readonly ATPROTO_OAUTH_PRIVATE_JWK?: string | undefined;
  readonly OAUTH_PROXY_SECRET?: string | undefined;
  readonly OAUTH_PROXY_PRODUCTION_URL?: string | undefined;
  readonly OIDC_LOGIN_PAGE_URL?: string | undefined;
  readonly API_URL?: string | undefined;
  readonly MCP_ISSUER_URL?: string | undefined;
  readonly MCP_RESOURCE_URL?: string | undefined;
}

/** A pending `verification` row as {@link resolvePasskeyUser} reads it. */
export interface VerificationRow {
  readonly value: string;
  readonly expiresAt: Date;
}

/** Options accepted by {@link PasskeyUserAdapter.findUserByEmail}. */
export interface FindUserByEmailOptions {
  includeAccounts: boolean;
}

/** Minimal user record returned by {@link PasskeyUserAdapter.findUserByEmail}. */
export interface PasskeyLookupUser {
  id: string;
  name: string;
  did?: string | null;
}

/** Minimal linked account entry returned by {@link PasskeyUserAdapter.findUserByEmail}. */
export interface PasskeyLookupAccount {
  providerId: string;
}

/** Account lookup result returned by {@link PasskeyUserAdapter.findUserByEmail}. */
export interface PasskeyUserLookupResult {
  user: PasskeyLookupUser;
  accounts?: readonly PasskeyLookupAccount[];
}

/** Input required to create a verified user during passwordless passkey sign-up. */
export interface CreatePasskeyUserInput {
  name: string;
  email: string;
  emailVerified: boolean;
}

/** Minimal user identity returned by {@link resolvePasskeyUser}. */
export interface ResolvedPasskeyUser {
  id: string;
  name: string;
}

/**
 * The minimal Better Auth internal-adapter surface {@link resolvePasskeyUser} needs to consume a
 * verified-intent and find-or-resume the signing-up user.
 *
 * @remarks
 * A structural slice of Better Auth's `ctx.context.internalAdapter` (plus a `countPasskeys` helper
 * the wiring backs with a direct query) so the resolver is a pure, directly unit-testable function.
 */
export interface PasskeyUserAdapter {
  findVerificationValue(identifier: string): Promise<VerificationRow | null>;
  deleteVerificationByIdentifier(identifier: string): Promise<void>;
  findUserByEmail(
    email: string,
    options?: FindUserByEmailOptions,
  ): Promise<PasskeyUserLookupResult | null>;
  countPasskeys(userId: string): Promise<number>;
  createUser(data: CreatePasskeyUserInput): Promise<ResolvedPasskeyUser>;
}

/** A social provider a user can sign in / link an account with. */
export type SocialProvider =
  'google' | 'github' | 'linear' | 'notion' | 'apple' | 'discord' | 'microsoft';

/** Minimal user identity embedded in {@link GoogleCallbackSession}. */
export interface GoogleCallbackSessionUser {
  id: string;
}

/** Minimal freshly-minted session payload forwarded to {@link syncStaffOnGoogleCallback}. */
export interface GoogleCallbackSession {
  user: GoogleCallbackSessionUser;
}
