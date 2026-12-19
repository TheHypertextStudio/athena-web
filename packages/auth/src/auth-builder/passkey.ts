/**
 * `@docket/auth` — passkey guards, verified-intent user resolution, and WebAuthn plugin setup.
 */
import { passkey } from '@better-auth/passkey';
import { account, db, passkey as passkeyTable, user as userTable } from '@docket/db';
import { PREVIOUSLY_REGISTERED_CODE } from '@docket/identity-access/passkey-errors-contract';
import type { BetterAuthPlugin } from 'better-auth';
import { APIError } from 'better-auth/api';
import { eq } from 'drizzle-orm';

import { getRecoveryCodeStatus } from '../backup-codes';
import { derivePasskeyLabel } from '../passkey-label';
import { passkeyMigrationPlugin } from '../passkey-migration';
import { consumeSignupIntent } from '../signup-intent';
import type { AuthDeps, AuthEnv, PasskeyUserAdapter, ResolvedPasskeyUser } from './types';

const PASSKEY_USER_VERIFICATION_REQUIRED = 'passkey_user_verification_required';

/**
 * How a passwordless sign-up reaches Better Auth's user-creation gate. The account is created as
 * its first passkey registers, after the sign-up challenge proved the email, which none of Better
 * Auth's built-in methods describes.
 */
export const PASSKEY_SIGN_UP_SOURCE = { method: 'passkey' } as const;

/** What a person is told when {@link canRemovePasskey} refuses, on every surface that asks. */
export const LAST_PASSKEY_MESSAGE =
  'Add a recovery code or a linked sign-in provider before removing your last passkey.';

/** Reject an ordinary passkey ceremony that did not verify the person operating the authenticator. */
function requirePasskeyUserVerification(userVerified: boolean | undefined): void {
  if (userVerified === true) return;
  throw new APIError('UNAUTHORIZED', {
    code: PASSKEY_USER_VERIFICATION_REQUIRED,
    message: 'Passkey user verification is required.',
  });
}

/**
 * Whether removing one passkey leaves another supported account-recovery path.
 * @param userId - The owner whose remaining methods are checked.
 * @param database - The transaction holding the owner's credential-change lock, when mutating.
 */
export async function canRemovePasskey(
  userId: string,
  database: Pick<typeof db, 'select'> = db,
): Promise<boolean> {
  const remaining = await database
    .select({ id: passkeyTable.id })
    .from(passkeyTable)
    .where(eq(passkeyTable.userId, userId))
    .limit(2);
  if (remaining.length > 1) return true;
  const [codes, linkedAccounts, owner] = await Promise.all([
    getRecoveryCodeStatus(userId, database),
    database.select({ id: account.id }).from(account).where(eq(account.userId, userId)).limit(1),
    database
      .select({ did: userTable.did })
      .from(userTable)
      .where(eq(userTable.id, userId))
      .limit(1),
  ]);
  // An ATProto DID signs the account in through the person's own server.
  return (codes?.remaining ?? 0) > 0 || linkedAccounts.length > 0 || Boolean(owner[0]?.did);
}

/**
 * Resolve the user a passkey is being registered for during passwordless sign-up.
 *
 * @remarks
 * Wired into `@better-auth/passkey` as `registration.resolveUser` (invoked with no session, since
 * `requireSession: false`). The `context` is the single-use verified-intent minted by the
 * {@link signupChallenge} plugin *after* the caller proved inbox ownership — so a passkey can only
 * ever be bound to an email the caller controls. The intent is consumed here (single use). Behavior
 * once the proven email is known:
 *
 * - **No account for the email** → create it (`emailVerified: true` — now genuinely verified) and
 *   attach the passkey. Going through `internalAdapter.createUser` fires the hub-birth hook.
 * - **Account exists with a passkey, a linked social account or an ATProto DID** → reject: this is a returning user
 *   who should sign in / recover, not sign up again. Never graft a new credential onto it.
 * - **Account exists with no credential yet** (an abandoned sign-up whose ceremony was cancelled
 *   after the user row was created) → resume by returning it, so a retry can attach the passkey.
 *
 * @param adapter - The Better Auth internal-adapter slice (+ `countPasskeys`).
 * @param context - The verified-intent identifier from the registration request.
 * @throws {Error} when `context` is absent/malformed, or the intent is invalid/expired, or an
 * account with a credential already exists for the proven email.
 */
export async function resolvePasskeyUser(
  adapter: PasskeyUserAdapter,
  context: string | null | undefined,
): Promise<ResolvedPasskeyUser> {
  if (!context) throw new Error('passkey sign-up: registration context is required');
  const intent = await consumeSignupIntent(adapter, context);
  if (intent === 'malformed') throw new Error('passkey sign-up: invalid registration context');
  if (intent === 'invalid') {
    throw new Error('passkey sign-up: registration intent is invalid or expired');
  }

  const existing = await adapter.findUserByEmail(intent.email, { includeAccounts: true });
  if (existing?.user) {
    const hasSocial = (existing.accounts?.length ?? 0) > 0;
    // An ATProto DID is the account's identity and signs it in, so it counts as a credential.
    const hasDid = Boolean(existing.user.did);
    const hasPasskey = (await adapter.countPasskeys(existing.user.id)) > 0;
    if (hasSocial || hasDid || hasPasskey) {
      throw new APIError('BAD_REQUEST', {
        code: PREVIOUSLY_REGISTERED_CODE,
        message: 'An account already exists for this email.',
      });
    }
    return { id: existing.user.id, name: existing.user.name };
  }

  const created = await adapter.createUser({
    name: intent.name,
    email: intent.email,
    emailVerified: true,
  });
  return { id: created.id, name: created.name };
}

/** Return the temporary old-RP plugin only while migration names a distinct source RP. */
export function configuredPasskeyMigration(e: AuthEnv, deps: AuthDeps): BetterAuthPlugin[] {
  return !e.BETTER_AUTH_PASSKEY_LEGACY_RP_ID ||
    e.BETTER_AUTH_PASSKEY_LEGACY_RP_ID === e.BETTER_AUTH_PASSKEY_RP_ID
    ? []
    : [passkeyMigrationPlugin(e, deps.migrationWebAuthn, deps.migrationDatabase)];
}

/** Build the configured `@better-auth/passkey` plugin with user-verification enforcement. */
export function buildPasskeyPlugin(
  e: AuthEnv,
  passkeyOrigins: string[] | undefined,
): BetterAuthPlugin {
  return passkey({
    rpID: e.BETTER_AUTH_PASSKEY_RP_ID,
    rpName: e.BETTER_AUTH_PASSKEY_RP_NAME,
    ...(passkeyOrigins ? { origin: passkeyOrigins } : {}),
    authenticatorSelection: { userVerification: 'required' },
    registration: {
      requireSession: false,
      afterVerification: async ({ ctx, verification, clientData }) => {
        const registrationInfo = verification.registrationInfo;
        requirePasskeyUserVerification(registrationInfo?.userVerified);
        return {
          name: derivePasskeyLabel({
            aaguid: registrationInfo?.aaguid,
            userAgent: ctx.headers?.get('user-agent'),
            deviceType: registrationInfo?.credentialDeviceType,
            backedUp: registrationInfo?.credentialBackedUp,
            transports: clientData.response.transports,
          }),
        };
      },
      resolveUser: ({ ctx, context }) =>
        resolvePasskeyUser(
          {
            findVerificationValue: (id) => ctx.context.internalAdapter.findVerificationValue(id),
            deleteVerificationByIdentifier: (id) =>
              ctx.context.internalAdapter.deleteVerificationByIdentifier(id),
            findUserByEmail: (email, options) =>
              ctx.context.internalAdapter.findUserByEmail(email, options),
            createUser: (data) =>
              ctx.context.internalAdapter.createUser(data, PASSKEY_SIGN_UP_SOURCE),
            countPasskeys: async (userId) => {
              const rows = await db
                .select({ id: passkeyTable.id })
                .from(passkeyTable)
                .where(eq(passkeyTable.userId, userId));
              return rows.length;
            },
          },
          context,
        ),
    },
    authentication: {
      afterVerification: async ({ verification, clientData }) => {
        requirePasskeyUserVerification(verification.authenticationInfo.userVerified);
        await db
          .update(passkeyTable)
          .set({ lastUsedAt: new Date() })
          .where(eq(passkeyTable.credentialID, clientData.id));
      },
    },
  });
}
