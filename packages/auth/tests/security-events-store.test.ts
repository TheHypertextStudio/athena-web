import { resolve } from 'node:path';

import { account, actor, db, integration, organization, session, user } from '@docket/db';
import { assertDefined } from '@docket/test-utils';
import { setTokenUtil } from 'better-auth/oauth2';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, describe, expect, it } from 'vitest';

import { auth, readStoredOAuthToken } from '../src/index';
import {
  SECURITY_EVENTS_WEBHOOK_BASE_PATH,
  handleDocketSecurityEvent,
  isProviderIdentityDisabled,
} from '../src/security-events';
import {
  GOOGLE_RISC_EVENT_TYPES,
  SecurityEventTokenVerifier,
  createGoogleRiscProfile,
} from '../src/vendor/security-events';

const CLIENT_ID = 'docket.apps.googleusercontent.com';
const SUBJECT = 'google-sub-store';
const REFRESH_TOKEN = '1//0gStoredRefreshTokenExample';

beforeAll(async () => {
  await migrate(db as never, {
    migrationsFolder: resolve(import.meta.dirname, '../../db/drizzle'),
  });
});

const keys = crypto.subtle.generateKey(
  {
    name: 'RSASSA-PKCS1-v1_5',
    modulusLength: 2048,
    publicExponent: new Uint8Array([1, 0, 1]),
    hash: 'SHA-256',
  },
  true,
  ['sign', 'verify'],
);

/** Sign and deliver one Google event to the real database store. */
async function deliver(jti: string, events: Record<string, unknown>): Promise<number> {
  const pair = await keys;
  const jwk = { ...(await crypto.subtle.exportKey('jwk', pair.publicKey)), kid: 'k', use: 'sig' };
  const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = `${encode({ alg: 'RS256', kid: 'k' })}.${encode({
    iss: 'https://accounts.google.com',
    aud: CLIENT_ID,
    iat: 1_700_000_000,
    jti,
    events,
  })}`;
  const signature = await crypto.subtle.sign(
    { name: 'RSASSA-PKCS1-v1_5' },
    pair.privateKey,
    new TextEncoder().encode(input),
  );
  const response = await handleDocketSecurityEvent(
    'google',
    new Request(`https://api.example.com${SECURITY_EVENTS_WEBHOOK_BASE_PATH}/google`, {
      method: 'POST',
      headers: { 'content-type': 'application/secevent+jwt' },
      body: `${input}.${Buffer.from(signature).toString('base64url')}`,
    }),
    { GOOGLE_CLIENT_ID: CLIENT_ID },
    {
      readStoredToken: readStoredOAuthToken,
      verifier: new SecurityEventTokenVerifier({
        profile: createGoogleRiscProfile(),
        audiences: [CLIENT_ID],
        fetchImpl: async (url) =>
          Response.json(
            (url instanceof Request ? url.url : url.toString()).includes('risc-configuration')
              ? { issuer: 'https://accounts.google.com', jwks_uri: 'https://example.com/certs' }
              : { keys: [jwk] },
          ),
      }),
    },
  );
  return response.status;
}

const googleSubject = {
  subject_type: 'iss-sub',
  iss: 'https://accounts.google.com',
  sub: SUBJECT,
};

/** A person signed in with Google, with a connector paid for by that account. */
async function linkedPerson() {
  const [owner] = await db
    .insert(user)
    .values({ name: 'Owner', email: 'risc-owner@example.com' })
    .returning();
  const userId = assertDefined(owner).id;
  const [org] = await db.insert(organization).values({ name: 'RISC', slug: 'risc' }).returning();
  const [ownerActor] = await db
    .insert(actor)
    .values({
      organizationId: assertDefined(org).id,
      userId,
      kind: 'human',
      displayName: 'Owner',
    })
    .returning();
  // Stored the way Better Auth stores it, so a match proves the token is read back first.
  const stored = await setTokenUtil(REFRESH_TOKEN, await auth.$context);
  const [linked] = await db
    .insert(account)
    .values({ userId, providerId: 'google', accountId: SUBJECT, refreshToken: stored })
    .returning();
  const [connector] = await db
    .insert(integration)
    .values({
      organizationId: assertDefined(org).id,
      createdBy: assertDefined(ownerActor).id,
      provider: 'gtasks',
      pattern: 'connector',
      roles: ['work'],
      externalAccountId: SUBJECT,
      status: 'connected',
      syncMode: 'mirror',
    })
    .returning();
  await db.insert(session).values({
    id: 'risc-session',
    userId,
    token: 'risc-session-token',
    expiresAt: new Date(Date.now() + 60_000),
    updatedAt: new Date(),
  });
  return {
    userId,
    accountRowId: assertDefined(linked).id,
    connectorId: assertDefined(connector).id,
  };
}

async function expectTokenClearedAndConnectorPaused(
  person: Awaited<ReturnType<typeof linkedPerson>>,
): Promise<void> {
  const [cleared] = await db.select().from(account).where(eq(account.id, person.accountRowId));
  const [paused] = await db
    .select()
    .from(integration)
    .where(eq(integration.id, person.connectorId));
  expect(assertDefined(cleared).refreshToken).toBeNull();
  expect(assertDefined(paused).status).toBe('error');
}

/** Ask the session hook about a Google ID token sign-in from a phone. */
async function allowsNativeGoogleSignIn(userId: string): Promise<unknown> {
  const before = assertDefined(auth.options.databaseHooks?.session?.create?.before);
  const context = { path: '/sign-in/social', body: { provider: 'google' } };
  return before({ userId } as never, context as never);
}

describe('security events against the database', () => {
  it('revokes a stored token, ends sessions, and holds a hijacked identity', async () => {
    const person = await linkedPerson();
    const digest = await crypto.subtle.digest(
      'SHA-512',
      await crypto.subtle.digest('SHA-512', new TextEncoder().encode(REFRESH_TOKEN)),
    );

    expect(
      await deliver('store-token', {
        [GOOGLE_RISC_EVENT_TYPES.TOKEN_REVOKED]: {
          subject: {
            token_type: 'refresh_token',
            token_identifier_alg: 'hash_base64_sha512_sha512',
            token: Buffer.from(digest).toString('base64'),
          },
        },
      }),
    ).toBe(202);
    await expectTokenClearedAndConnectorPaused(person);

    const disabled = {
      [GOOGLE_RISC_EVENT_TYPES.ACCOUNT_DISABLED]: { subject: googleSubject, reason: 'hijacking' },
    };
    expect(await deliver('store-disable', disabled)).toBe(202);
    expect(await deliver('store-disable', disabled)).toBe(202);
    expect(await db.select().from(session).where(eq(session.userId, person.userId))).toEqual([]);
    expect(await isProviderIdentityDisabled('google', SUBJECT)).toBe(true);

    expect(await allowsNativeGoogleSignIn(person.userId)).toBe(false);
    const relink = assertDefined(auth.options.databaseHooks?.account?.create?.before);
    expect(await relink({ providerId: 'google', accountId: SUBJECT } as never, null)).toBe(false);

    await deliver('store-enable', {
      [GOOGLE_RISC_EVENT_TYPES.ACCOUNT_ENABLED]: { subject: googleSubject },
    });
    expect(await allowsNativeGoogleSignIn(person.userId)).toBe(true);
  });
});
