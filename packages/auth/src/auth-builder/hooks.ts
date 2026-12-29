/**
 * `@docket/auth` — Better Auth request middleware (`before`/`after`) and Drizzle database hooks.
 */
import { actor, db, hub, integration, session } from '@docket/db';
import {
  parseWithheldConnectors,
  withheldConnectorsRequested,
} from '@docket/identity-access/google-oauth-contract';
import { SESSION_OWNER_HEADER } from '@docket/identity-access/session-contract';
import type { BetterAuthOptions } from 'better-auth';
import { APIError, createAuthMiddleware, getSessionFromCtx } from 'better-auth/api';
import { and, eq, inArray, ne } from 'drizzle-orm';

import { passkeyAddedEmail, recoveryCodeUsedEmail } from '../emails';
import { isProviderIdentityDisabled, isUserProviderDisabled } from '../security-events';
import { dispatchSecurityNotice, isReturnedObject } from '../security-notices';
import {
  adminGoogleSsoEnabled,
  canUseGoogleOAuth,
  isAdminOrigin,
  syncStaffOnGoogleCallback,
} from './google-sso';
import type { AuthDeps, AuthEnv } from './types';

type AuthMiddlewareHandler = Parameters<typeof createAuthMiddleware>[0];
type AuthMiddlewareCtx = Parameters<AuthMiddlewareHandler>[0];
type NewSessionRecord = NonNullable<AuthMiddlewareCtx['context']['newSession']>;
type DatabaseHooks = NonNullable<BetterAuthOptions['databaseHooks']>;
type AccountDeleteAfter = NonNullable<
  NonNullable<NonNullable<DatabaseHooks['account']>['delete']>['after']
>;
type DeletedAccountRecord = Parameters<AccountDeleteAfter>[0];

/**
 * Connector rows funded by each Better Auth identity provider.
 *
 * @remarks
 * Unlinking an identity revokes the grant every connector in its list borrows, so those rows are
 * demoted to `error` rather than left claiming to be connected. A provider missing from this map
 * is therefore not a cosmetic omission: its integration keeps reporting `connected` after the
 * grant is gone, right up until the next sync fails — which is precisely the "never report
 * success when nothing happened" invariant being broken.
 */
const CONNECTORS_BY_IDENTITY: Readonly<Record<string, readonly string[]>> = {
  google: ['calendar', 'drive', 'gmail', 'gtasks'],
  github: ['github'],
  linear: ['linear'],
  microsoft: ['outlook'],
  notion: ['notion'],
};

/** Require `/sign-out` to carry the matching expected session owner header. */
async function enforceSignOutOwner(ctx: AuthMiddlewareCtx): Promise<void> {
  const expectedUserId = ctx.getHeader(SESSION_OWNER_HEADER);
  if (!expectedUserId) {
    throw new APIError('BAD_REQUEST', {
      code: 'session_owner_required',
      message: 'Sign-out requires the account that started the action.',
    });
  }
  const currentSession = await getSessionFromCtx(ctx);
  if (currentSession?.user.id !== expectedUserId) {
    throw new APIError('CONFLICT', {
      code: 'session_owner_changed',
      message: 'The active account changed before sign-out completed.',
    });
  }
}

/** Whether this person already set up a connection for every one of these connectors. */
async function ownsConnections(userId: string, connectors: readonly string[]): Promise<boolean> {
  const rows = await db
    .selectDistinct({ provider: integration.provider })
    .from(integration)
    .innerJoin(actor, eq(actor.id, integration.createdBy))
    .where(and(eq(actor.userId, userId), inArray(integration.provider, [...connectors])));
  return rows.length === connectors.length;
}

/**
 * Refuse a Google consent request for a connector this deployment withholds.
 *
 * @remarks
 * Hiding the button is not enough, because this endpoint takes its scopes from the caller. A
 * person whose connection predates the hold may still renew its grant; otherwise an expired token
 * would end a connection that is supposed to keep working.
 */
async function refuseWithheldConnectorScopes(ctx: AuthMiddlewareCtx, e: AuthEnv): Promise<void> {
  if (ctx.path !== '/sign-in/social' && ctx.path !== '/link-social') return;
  const scopes = (ctx.body as { scopes?: unknown } | undefined)?.scopes;
  if (!Array.isArray(scopes)) return;
  const requested = withheldConnectorsRequested(
    scopes.filter((scope): scope is string => typeof scope === 'string'),
    parseWithheldConnectors(e.CONNECTORS_WITHHELD),
  );
  if (requested.length === 0) return;
  const currentSession = ctx.path === '/link-social' ? await getSessionFromCtx(ctx) : null;
  if (currentSession && (await ownsConnections(currentSession.user.id, requested))) return;
  throw new APIError('FORBIDDEN', {
    code: 'connector_unavailable',
    message: 'This connection is not available yet.',
  });
}

/** Gate product Google OAuth behind the rollout check while allowing operator console SSO. */
async function enforceGoogleOAuthGate(
  ctx: AuthMiddlewareCtx,
  e: AuthEnv,
  deps: AuthDeps,
): Promise<void> {
  const provider = (ctx.body as { provider?: unknown } | undefined)?.provider;
  if (provider !== 'google') return;

  if (ctx.path === '/sign-in/social' && !canUseGoogleOAuth(e, null)) {
    // Operator SSO is exempt: the staged-rollout gate exists for Google's consent-screen
    // verification of the PRODUCT app, and the console is a different, domain-confined
    // audience whose access is decided by Workspace group membership either way. The
    // exemption is only as wide as the admin origin, and only while operator SSO is on.
    const fromConsole =
      adminGoogleSsoEnabled(e, deps) && isAdminOrigin(e, ctx.headers?.get('origin'));
    if (!fromConsole) {
      throw new APIError('FORBIDDEN', {
        message: 'Google sign-in is in private production testing.',
      });
    }
  }
  if (ctx.path === '/link-social') {
    const currentSession = await getSessionFromCtx(ctx);
    if (!canUseGoogleOAuth(e, currentSession?.user.email)) {
      throw new APIError('FORBIDDEN', {
        message: 'Google connections are currently limited to production test users.',
      });
    }
  }
}

/** Revoke all other sessions and send a security notice after a backup-code sign-in. */
async function handleRecoveryCodeSignIn(newSession: NewSessionRecord): Promise<void> {
  const userId = newSession.user.id;
  const keepToken = newSession.session.token;

  // The account holder already proved their identity with a valid code — a failure below
  // (mailer down, transports never configured, a transient DB error) must never undo that
  // grant by failing the response, so every side effect here is best-effort.
  try {
    // Revoke every other session — a recovery-code sign-in means the account holder lost
    // whatever device/browser held their passkey, so anything else that's still "logged in"
    // (including that lost device) should not stay trusted on their say-so alone.
    await db.delete(session).where(and(eq(session.userId, userId), ne(session.token, keepToken)));
  } catch {
    // Best-effort — see remark above.
  }

  // Notify the account holder a recovery code was used — the one gap regenerating codes
  // already closed (that sends its own security notice) but actually USING one to sign in
  // did not, so a stolen/leaked code got in silently.
  await dispatchSecurityNotice(
    newSession.user,
    recoveryCodeUsedEmail({ name: newSession.user.name }),
  );
}

/** Build the `before` middleware enforcing session-owner sign-out and Google OAuth gating. */
function buildBeforeHook(e: AuthEnv, deps: AuthDeps): ReturnType<typeof createAuthMiddleware> {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path === '/sign-out') {
      await enforceSignOutOwner(ctx);
      return;
    }
    await enforceGoogleOAuthGate(ctx, e, deps);
    await refuseWithheldConnectorScopes(ctx, e);
  });
}

/** Send the passkey-added notice when registration returned a valid JSON payload for a signed-in user. */
async function notifyPasskeyRegistered(ctx: AuthMiddlewareCtx): Promise<void> {
  if (!isReturnedObject(ctx.context.returned)) return;
  const user = ctx.context.session?.user;
  if (user) await dispatchSecurityNotice(user, passkeyAddedEmail({ name: user.name }));
}

/** Build the `after` middleware handling WebAuthn UV, cookie suppression, staff sync, and notices. */
function buildAfterHook(e: AuthEnv, deps: AuthDeps): ReturnType<typeof createAuthMiddleware> {
  return createAuthMiddleware(async (ctx) => {
    if (ctx.path === '/passkey/generate-authenticate-options') {
      const returned = ctx.context.returned;
      return isReturnedObject(returned) ? { ...returned, userVerification: 'required' } : undefined;
    }
    if (ctx.path === '/get-session' || ctx.path === '/sign-out') {
      // Browsers apply Set-Cookie before client code can inspect the response. A response that
      // started under account A may therefore arrive after account B signs in and must not
      // mutate the shared cookie names. Sign-out already revoked A's server row, so retaining
      // its inert token until expiry or the next sign-in does not retain access.
      ctx.context.responseHeaders?.delete('set-cookie');
      return;
    }
    if (ctx.path === '/callback/google') {
      // A Google sign-in just completed. Project the account's Workspace group membership onto
      // its `staff_user` row so the console reflects it on the very first request, rather than
      // making the operator wait for the next cron sweep. The sync swallows its own failures:
      // this hook has no error boundary, so a throw here would surface as a broken OAuth
      // callback rather than as a missing grant.
      await syncStaffOnGoogleCallback(e, deps, ctx.context.newSession);
      return;
    }
    if (ctx.path === '/passkey/verify-registration') {
      await notifyPasskeyRegistered(ctx);
      return;
    }
    // `ctx.context.newSession` is only populated when this call actually MINTED a session —
    // i.e. the real recovery path, not an already-authenticated session doing step-up 2FA (the
    // twoFactor plugin never calls `setSessionCookie` on that branch). This is the same signal
    // Better Auth's own `anonymous`/`multi-session` plugins read for the same purpose.
    if (ctx.path === '/two-factor/verify-backup-code' && ctx.context.newSession) {
      await handleRecoveryCodeSignIn(ctx.context.newSession);
    }
    return;
  });
}

/** Demote connectors funded by an unlinked external identity to `error`. */
async function demoteConnectorsForUnlinkedAccount(
  deletedAccount: DeletedAccountRecord,
): Promise<void> {
  const providers = CONNECTORS_BY_IDENTITY[deletedAccount.providerId];
  if (!providers || providers.length === 0) return;
  const ownerActors = await db
    .select({ id: actor.id })
    .from(actor)
    .where(eq(actor.userId, deletedAccount.userId));
  if (ownerActors.length === 0) return;
  await db
    .update(integration)
    .set({
      status: 'error',
      lastError: 'The linked account was removed. Reconnect an account to resume sync.',
      lastErrorAt: new Date(),
      syncStartedAt: null,
    })
    .where(
      and(
        inArray(
          integration.createdBy,
          ownerActors.map((row) => row.id),
        ),
        inArray(integration.provider, [...providers]),
        eq(integration.externalAccountId, deletedAccount.accountId),
      ),
    );
}

/** Build the Better Auth HTTP `hooks` (`before` and `after`) configuration. */
export function buildAuthHooks(
  e: AuthEnv,
  deps: AuthDeps,
): NonNullable<BetterAuthOptions['hooks']> {
  return {
    before: buildBeforeHook(e, deps),
    after: buildAfterHook(e, deps),
  };
}

/** Build the Better Auth `databaseHooks` for hub birth and unlinked-connector demotion. */
export function buildDatabaseHooks(): DatabaseHooks {
  return {
    user: {
      create: {
        after: async (createdUser) => {
          await db.insert(hub).values({ userId: createdUser.id });
        },
      },
    },
    account: {
      create: {
        before: async (createdAccount) => {
          if (
            typeof createdAccount.providerId === 'string' &&
            typeof createdAccount.accountId === 'string' &&
            (await isProviderIdentityDisabled(createdAccount.providerId, createdAccount.accountId))
          ) {
            return false;
          }
          return true;
        },
      },
      delete: {
        after: async (deletedAccount) => {
          await demoteConnectorsForUnlinkedAccount(deletedAccount);
        },
      },
    },
    session: {
      create: {
        before: async (createdSession, context) => {
          const request = context?.request instanceof Request ? context.request : null;
          const callbackMatch = request
            ? /^\/api\/auth\/callback\/([a-z0-9_-]+)$/i.exec(new URL(request.url).pathname)
            : null;
          const callbackProvider = callbackMatch?.[1];
          if (
            callbackProvider &&
            (await isUserProviderDisabled(createdSession.userId, callbackProvider))
          ) {
            return false;
          }
          return true;
        },
      },
    },
  };
}
