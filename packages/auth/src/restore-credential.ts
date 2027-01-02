/** `@docket/auth` — isolated Android Restore Credentials WebAuthn ceremonies. */
import { randomBytes } from 'node:crypto';

import {
  generateAuthenticationOptions,
  generateRegistrationOptions,
  verifyAuthenticationResponse,
  verifyRegistrationResponse,
} from '@simplewebauthn/server';
import { db, restoreCredential } from '@docket/db';
import { and, eq } from 'drizzle-orm';
import { type BetterAuthPlugin } from 'better-auth';
import { APIError, createAuthEndpoint, getSessionFromCtx } from 'better-auth/api';
import { expireCookie, setSessionCookie } from 'better-auth/cookies';
import * as z from 'zod';

import { type AuthEnv, parseTrustedOrigins } from './auth-builder';

/** Injectable WebAuthn boundary used by Restore Credentials and its deterministic tests. */
export interface RestoreWebAuthn {
  readonly generateRegistrationOptions: Narrowed<
    typeof generateRegistrationOptions,
    ChallengeOptions
  >;
  readonly generateAuthenticationOptions: Narrowed<
    typeof generateAuthenticationOptions,
    ChallengeOptions
  >;
  readonly verifyRegistrationResponse: Narrowed<
    typeof verifyRegistrationResponse,
    RegistrationVerification
  >;
  readonly verifyAuthenticationResponse: Narrowed<
    typeof verifyAuthenticationResponse,
    AuthenticationVerification
  >;
}

/** The slice of the database client the plugin touches; injectable so persistence faults are testable. */
export type RestoreDatabase = Pick<typeof db, 'insert' | 'select' | 'update' | 'delete'>;

/**
 * Build the Restore Credentials plugin around the configured RP and native-origin allowlist.
 *
 * @param authEnv - Auth environment providing the relying-party id, name, and native origins.
 * @param webAuthn - WebAuthn verification implementation (overridable for deterministic tests).
 * @param database - Database slice used to store and rotate restore credentials.
 * @returns The configured Better Auth plugin.
 */
export function restoreCredentialPlugin(
  authEnv: AuthEnv,
  webAuthn: RestoreWebAuthn = defaultWebAuthn,
  database: RestoreDatabase = db,
): BetterAuthPlugin {
  const deps: RestoreHandlerDeps = {
    authEnv,
    webAuthn,
    database,
    expectedOrigins: parseTrustedOrigins(authEnv.BETTER_AUTH_PASSKEY_NATIVE_ORIGINS),
  };
  return {
    id: 'restore-credential',
    endpoints: {
      generateRestoreRegistrationOptions: createRegisterOptionsEndpoint(deps),
      verifyRestoreRegistration: createVerifyRegistrationEndpoint(deps),
      generateRestoreAuthenticationOptions: createAuthOptionsEndpoint(deps),
      verifyRestoreAuthentication: createVerifyAuthEndpoint(deps),
      deleteRestoreCredential: createDeleteCredentialEndpoint(database),
    },
    // Only the two unauthenticated routes can be hammered by a stranger.
    rateLimit: [
      '/restore-credential/generate-authenticate-options',
      '/restore-credential/verify-authentication',
    ].map((allowed) => ({ pathMatcher: (path: string) => path === allowed, window: 60, max: 10 })),
  };
}

const CHALLENGE_TTL_S = 5 * 60;
const CHALLENGE_COOKIE_NAME = 'restore_credential_challenge';
const requestBody = z.looseObject({ id: z.string().min(1) });

type EndpointContext = Parameters<typeof getSessionFromCtx>[0];

/** The library call's input, with only the fields this plugin reads on the way back. */
type Narrowed<F extends (input: never) => unknown, R> = (input: Parameters<F>[0]) => Promise<R>;

interface RegistrationCredential {
  readonly id: string;
  readonly publicKey: Uint8Array;
  readonly counter: number;
  readonly transports?: readonly string[] | undefined;
}

interface RegistrationInfo {
  readonly credential: RegistrationCredential;
  readonly credentialDeviceType: string;
  readonly credentialBackedUp: boolean;
  readonly aaguid?: string | undefined;
}

interface RegistrationVerification {
  readonly verified: boolean;
  readonly registrationInfo?: RegistrationInfo | undefined;
}

interface AuthenticationInfo {
  readonly newCounter: number;
}

interface AuthenticationVerification {
  readonly verified: boolean;
  readonly authenticationInfo: AuthenticationInfo;
}

interface ChallengeOptions {
  readonly challenge: string;
}

interface ChallengePayload {
  readonly kind: 'register' | 'authenticate';
  readonly challenge: string;
  readonly userId?: string | undefined;
}

interface FreshRestoreUser {
  readonly id: string;
  readonly name: string;
  readonly email: string;
}

interface RestoreHandlerDeps {
  readonly authEnv: AuthEnv;
  readonly webAuthn: RestoreWebAuthn;
  readonly database: RestoreDatabase;
  readonly expectedOrigins: readonly string[];
}

const defaultWebAuthn: RestoreWebAuthn = {
  generateRegistrationOptions,
  generateAuthenticationOptions,
  verifyRegistrationResponse,
  verifyAuthenticationResponse,
};

/** Only errors created here may cross the sensitive ceremony boundary unchanged. */
class RestoreError extends APIError {}

/** Discard provider and persistence error details before Better Auth can log them. */
function safeRestoreHandler<T extends EndpointContext, R>(
  handler: (ctx: T) => Promise<R>,
): (ctx: T) => Promise<R> {
  return async (ctx) => {
    try {
      return await handler(ctx);
    } catch (error) {
      if (error instanceof RestoreError) throw error;
      throw new RestoreError('INTERNAL_SERVER_ERROR', {
        message: 'Restore operation could not be completed.',
      });
    }
  };
}

/** Fail closed when a session is absent or older than the configured credential-change window. */
async function requireFreshUser(ctx: EndpointContext): Promise<FreshRestoreUser> {
  const current = await getSessionFromCtx(ctx);
  if (!current) throw new RestoreError('UNAUTHORIZED', { message: 'Authentication required.' });
  const freshAgeMs = ctx.context.sessionConfig.freshAge * 1000;
  if (Date.now() - new Date(current.session.createdAt).getTime() > freshAgeMs) {
    throw new RestoreError('UNAUTHORIZED', {
      code: 'reauth_required',
      message: 'Re-authentication required.',
    });
  }
  return current.user;
}

function challengeCookie(ctx: EndpointContext): ReturnType<typeof ctx.context.createAuthCookie> {
  return ctx.context.createAuthCookie(CHALLENGE_COOKIE_NAME, { maxAge: CHALLENGE_TTL_S });
}

async function issueChallenge(ctx: EndpointContext, payload: ChallengePayload): Promise<void> {
  const identifier = `restore-credential:${randomBytes(24).toString('base64url')}`;
  await ctx.context.internalAdapter.createVerificationValue({
    identifier,
    value: JSON.stringify(payload),
    expiresAt: new Date(Date.now() + CHALLENGE_TTL_S * 1000),
  });
  const cookie = challengeCookie(ctx);
  await ctx.setSignedCookie(cookie.name, identifier, ctx.context.secret, cookie.attributes);
}

async function consumeChallenge(
  ctx: EndpointContext,
  expectedKind: ChallengePayload['kind'],
): Promise<ChallengePayload> {
  const cookie = challengeCookie(ctx);
  const identifier = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
  if (typeof identifier !== 'string') {
    throw new RestoreError('BAD_REQUEST', { message: 'Restore challenge is missing or expired.' });
  }
  const consumed = await ctx.context.internalAdapter.consumeVerificationValue(identifier);
  expireCookie(ctx, cookie);
  if (!consumed || consumed.expiresAt < new Date()) {
    throw new RestoreError('BAD_REQUEST', { message: 'Restore challenge is missing or expired.' });
  }
  const payload = JSON.parse(consumed.value) as ChallengePayload;
  if (payload.kind !== expectedKind) {
    throw new RestoreError('BAD_REQUEST', { message: 'Restore challenge is invalid.' });
  }
  return payload;
}

function createRegisterOptionsEndpoint(deps: RestoreHandlerDeps) {
  return createAuthEndpoint(
    '/restore-credential/generate-register-options',
    { method: 'GET' },
    safeRestoreHandler(async (ctx) => {
      const user = await requireFreshUser(ctx);
      const options = await deps.webAuthn.generateRegistrationOptions({
        rpID: deps.authEnv.BETTER_AUTH_PASSKEY_RP_ID,
        rpName: deps.authEnv.BETTER_AUTH_PASSKEY_RP_NAME,
        userID: Buffer.from(user.id),
        userName: user.email,
        userDisplayName: user.name,
        attestationType: 'none',
        authenticatorSelection: {
          residentKey: 'required',
          requireResidentKey: true,
          userVerification: 'required',
        },
      });
      await issueChallenge(ctx, {
        kind: 'register',
        challenge: options.challenge,
        userId: user.id,
      });
      return ctx.json(options);
    }),
  );
}

function createVerifyRegistrationEndpoint(deps: RestoreHandlerDeps) {
  return createAuthEndpoint(
    '/restore-credential/verify-registration',
    { method: 'POST', body: requestBody },
    safeRestoreHandler(async (ctx) => {
      const user = await requireFreshUser(ctx);
      if (deps.expectedOrigins.length === 0) {
        throw new RestoreError('BAD_REQUEST', { message: 'Restore challenge is invalid.' });
      }
      const challenge = await consumeChallenge(ctx, 'register');
      if (challenge.userId !== user.id) {
        throw new RestoreError('BAD_REQUEST', { message: 'Restore challenge is invalid.' });
      }
      const verification = await deps.webAuthn.verifyRegistrationResponse({
        response: ctx.body as never,
        expectedChallenge: challenge.challenge,
        expectedOrigin: [...deps.expectedOrigins],
        expectedRPID: deps.authEnv.BETTER_AUTH_PASSKEY_RP_ID,
        requireUserVerification: true,
      });
      const info = verification.registrationInfo;
      if (!verification.verified || !info) {
        throw new RestoreError('UNAUTHORIZED', {
          message: 'Restore credential was not verified.',
        });
      }
      const [record] = await deps.database
        .insert(restoreCredential)
        .values({
          userId: user.id,
          credentialID: info.credential.id,
          publicKey: Buffer.from(info.credential.publicKey).toString('base64url'),
          counter: info.credential.counter,
          deviceType: info.credentialDeviceType,
          backedUp: info.credentialBackedUp,
          transports: info.credential.transports?.join(','),
          aaguid: info.aaguid,
        })
        .returning({ id: restoreCredential.id });
      if (!record) {
        throw new RestoreError('INTERNAL_SERVER_ERROR', {
          message: 'Restore credential could not be saved.',
        });
      }
      return ctx.json({ status: true, recordId: record.id });
    }),
  );
}

function createAuthOptionsEndpoint(deps: RestoreHandlerDeps) {
  return createAuthEndpoint(
    '/restore-credential/generate-authenticate-options',
    { method: 'GET' },
    safeRestoreHandler(async (ctx) => {
      const options = await deps.webAuthn.generateAuthenticationOptions({
        rpID: deps.authEnv.BETTER_AUTH_PASSKEY_RP_ID,
        allowCredentials: [],
        userVerification: 'discouraged',
      });
      await issueChallenge(ctx, { kind: 'authenticate', challenge: options.challenge });
      return ctx.json(options);
    }),
  );
}

function createVerifyAuthEndpoint(deps: RestoreHandlerDeps) {
  return createAuthEndpoint(
    '/restore-credential/verify-authentication',
    { method: 'POST', body: requestBody },
    safeRestoreHandler(async (ctx) => {
      const challenge = await consumeChallenge(ctx, 'authenticate');
      if (deps.expectedOrigins.length === 0) {
        throw new RestoreError('UNAUTHORIZED', { message: 'Restore credential was not verified.' });
      }
      const [record] = await deps.database
        .select()
        .from(restoreCredential)
        .where(eq(restoreCredential.credentialID, ctx.body.id))
        .limit(1);
      if (!record) {
        throw new RestoreError('UNAUTHORIZED', { message: 'Restore credential was not verified.' });
      }
      const verification = await deps.webAuthn.verifyAuthenticationResponse({
        response: ctx.body as never,
        expectedChallenge: challenge.challenge,
        expectedOrigin: [...deps.expectedOrigins],
        expectedRPID: deps.authEnv.BETTER_AUTH_PASSKEY_RP_ID,
        credential: {
          id: record.credentialID,
          publicKey: Buffer.from(record.publicKey, 'base64url'),
          counter: record.counter,
          transports: record.transports?.split(',') as never,
        },
        requireUserVerification: false,
      });
      if (!verification.verified) {
        throw new RestoreError('UNAUTHORIZED', { message: 'Restore credential was not verified.' });
      }
      // Verification may yield while another request revokes or advances this credential.
      // A successful compare-and-update is the authentication decision's linearization point.
      const [updated, user] = await Promise.all([
        deps.database
          .update(restoreCredential)
          .set({ counter: verification.authenticationInfo.newCounter, lastUsedAt: new Date() })
          .where(
            and(eq(restoreCredential.id, record.id), eq(restoreCredential.counter, record.counter)),
          )
          .returning({ id: restoreCredential.id }),
        ctx.context.internalAdapter.findUserById(record.userId),
      ]);
      if (updated.length !== 1) {
        throw new RestoreError('UNAUTHORIZED', { message: 'Restore credential was not verified.' });
      }
      if (!user) throw new RestoreError('UNAUTHORIZED', { message: 'Account not found.' });
      const session = await ctx.context.internalAdapter.createSession(user.id);
      await setSessionCookie(ctx, { session, user });
      return ctx.json({ status: true, recordId: record.id });
    }),
  );
}

function createDeleteCredentialEndpoint(database: RestoreDatabase) {
  return createAuthEndpoint(
    '/restore-credential/delete',
    { method: 'POST', body: z.object({ recordId: z.string().min(1) }) },
    safeRestoreHandler(async (ctx) => {
      const current = await getSessionFromCtx(ctx);
      if (!current) throw new RestoreError('UNAUTHORIZED', { message: 'Authentication required.' });
      const deleted = await database
        .delete(restoreCredential)
        .where(
          and(
            eq(restoreCredential.id, ctx.body.recordId),
            eq(restoreCredential.userId, current.user.id),
          ),
        )
        .returning({ id: restoreCredential.id });
      if (deleted.length === 0) {
        throw new RestoreError('NOT_FOUND', { message: 'Restore credential not found.' });
      }
      return ctx.json({ status: true });
    }),
  );
}
