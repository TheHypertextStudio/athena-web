/**
 * `@docket/auth` — Google OAuth staged-rollout gating and operator console SSO sync helpers.
 */
import { db } from '@docket/db';
import { isRealValue } from '@docket/env';

import { syncStaffOnSignIn } from '../staff-google-sync';
import { parseTrustedOrigins } from './origins';
import type { AuthDeps, AuthEnv, GoogleCallbackSession } from './types';

/** Environment subset required to evaluate Google OAuth staged-rollout availability. */
export type GoogleOAuthRolloutEnv = Pick<
  AuthEnv,
  'APP_MODE' | 'GOOGLE_OAUTH_PUBLIC' | 'GOOGLE_OAUTH_TEST_EMAILS'
>;

/** Whether a Docket account may start Google OAuth at the current release stage. */
export function canUseGoogleOAuth(
  e: GoogleOAuthRolloutEnv,
  email: string | null | undefined,
): boolean {
  if (e.APP_MODE === 'local' || e.APP_MODE === 'test' || e.GOOGLE_OAUTH_PUBLIC === true)
    return true;
  const normalized = email?.trim().toLowerCase();
  if (!normalized) return false;
  return parseTrustedOrigins(e.GOOGLE_OAUTH_TEST_EMAILS)
    .map((candidate) => candidate.toLowerCase())
    .includes(normalized);
}

/**
 * Whether a Google sign-in starting from `origin` is the operator console's, not the product's.
 *
 * @remarks
 * The product app's Google sign-in stays behind {@link canUseGoogleOAuth}'s staged-rollout gate,
 * which is about Google's own consent-screen verification. Operator SSO is a different question
 * entirely — it is confined to a Workspace domain and gated on group membership, so the
 * verification rollout has no bearing on it. Matching on the browser-set `Origin` header keeps
 * the two apart: it is a forbidden header, so page script cannot forge it.
 *
 * Returns false when no admin origin is configured, so a missing `ADMIN_URL` fails closed.
 */
export function isAdminOrigin(e: AuthEnv, origin: string | null | undefined): boolean {
  if (!isRealValue(e.ADMIN_URL) || !origin) return false;
  try {
    return new URL(origin).origin === new URL(e.ADMIN_URL).origin;
  } catch {
    return false;
  }
}

/** Whether operator SSO is switched on AND a directory is available to answer group questions. */
export function adminGoogleSsoEnabled(e: AuthEnv, deps: AuthDeps): boolean {
  return e.ADMIN_GOOGLE_SSO_ENABLED === true && deps.googleDirectory !== undefined;
}

/**
 * Project a just-signed-in Google account's Workspace groups onto its `staff_user` row.
 *
 * @remarks
 * Extracted from the `after` hook so the decision is reachable without driving a full OAuth
 * round trip. `newSession` is only populated when the callback actually MINTED a session, which
 * is what distinguishes a sign-in from an account-linking callback — a link must not silently
 * re-grade the linker's operator tier.
 *
 * @param e - The validated env slice.
 * @param deps - The builder dependencies, supplying the directory.
 * @param newSession - Better Auth's freshly minted session, or null/undefined when none was.
 */
export async function syncStaffOnGoogleCallback(
  e: AuthEnv,
  deps: AuthDeps,
  newSession: GoogleCallbackSession | null | undefined,
): Promise<void> {
  const directory = deps.googleDirectory;
  if (!newSession || !directory || e.ADMIN_GOOGLE_SSO_ENABLED !== true) return;
  await syncStaffOnSignIn(db, directory, {
    userId: newSession.user.id,
    config: {
      groupRoles: e.ADMIN_GOOGLE_GROUP_ROLES,
      workspaceDomain: e.GOOGLE_WORKSPACE_DOMAIN,
    },
  });
}
