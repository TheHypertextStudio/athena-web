/**
 * `@docket/auth` — Provider-agnostic RFC 8417/8935 security-event webhook handler and identity guard.
 *
 * Implements TheHypertextStudio/product-standards `docs/reference/security-events.md` using the
 * shared zero-dependency verifier synced from `packages/ts/security-events`.
 */
import {
  account,
  actor,
  db,
  identityProviderSecurityState,
  integration,
  oauthAccessToken,
  oauthRefreshToken,
  securityEventDedup,
  session,
} from '@docket/db';
import { env as apiEnv } from '@docket/env/api';
import { symmetricDecrypt } from 'better-auth/crypto';
import { and, eq, inArray, isNotNull, isNull, lt } from 'drizzle-orm';

import {
  GOOGLE_RISC_PROVIDER_ID,
  SECURITY_EVENTS_WEBHOOK_BASE_PATH,
  SecurityEventTokenVerifier,
  createGoogleRiscProfile,
  handleSecurityEventRequest,
  parseSecurityEventAudiences,
  type SecurityEventHandlers,
  type SecurityEventProviderProfile,
  type SecurityEventTokenSubject,
} from './vendor/security-events';

export { SECURITY_EVENTS_WEBHOOK_BASE_PATH };

const CONNECTORS_BY_PROVIDER: Readonly<Record<string, readonly string[]>> = {
  google: ['calendar', 'drive', 'gmail', 'gtasks'],
  github: ['github'],
  linear: ['linear'],
  microsoft: ['outlook'],
  notion: ['notion'],
};

const GOOGLE_RISC_PROFILE = createGoogleRiscProfile();
const verifiersByCacheKey = new Map<string, SecurityEventTokenVerifier>();

export interface DocketSecurityEventEnv {
  readonly GOOGLE_CLIENT_ID?: string | undefined;
  readonly GOOGLE_RISC_CLIENT_IDS?: string | undefined;
}

export interface DocketSecurityEventClaimRecord {
  providerId: string;
  jti: string;
  eventTypes: string[];
  receivedAtMs: number;
  expiresAtMs: number;
}

export interface DocketSecurityEventAccountRow {
  id: string;
  userId: string;
}

export interface DocketSecurityEventRefreshTokenRow {
  id: string;
  userId: string;
  accountId: string;
  refreshToken: string;
}

export interface DocketSecurityEventStore {
  claimEvent(record: DocketSecurityEventClaimRecord): Promise<boolean>;
  /** Forget a claimed event whose handling failed, so the provider's retry is processed. */
  releaseEvent(providerId: string, jti: string): Promise<void>;
  findProviderAccountsBySubject(
    providerId: string,
    providerSubject: string,
  ): Promise<DocketSecurityEventAccountRow[]>;
  listProviderRefreshTokens(providerId: string): Promise<DocketSecurityEventRefreshTokenRow[]>;
  revokeUserSessions(userId: string, now: Date): Promise<void>;
  clearProviderAccountTokens(accountRowId: string, now: Date): Promise<void>;
  demoteProviderIntegrations(
    providerId: string,
    userId: string,
    providerSubject: string,
    now: Date,
  ): Promise<void>;
  setProviderSignInDisabled(
    providerId: string,
    providerSubject: string,
    disabled: boolean,
    reason: string | null,
    now: Date,
  ): Promise<void>;
}

function sharedVerifier(
  profile: SecurityEventProviderProfile,
  audiences: string[],
): SecurityEventTokenVerifier {
  const key = `${profile.providerId}:${[...audiences].sort().join(',')}`;
  let verifier = verifiersByCacheKey.get(key);
  if (!verifier) {
    verifier = new SecurityEventTokenVerifier({ profile, audiences });
    verifiersByCacheKey.set(key, verifier);
  }
  return verifier;
}

/**
 * Decrypt a refresh token as Better Auth stores it (`account.encryptOAuthTokens`), so it can be
 * compared with the plain token a provider names in an event.
 *
 * @returns The plain token, or `null` when the stored value cannot be decrypted.
 */
async function readStoredRefreshToken(stored: string, secret: string): Promise<string | null> {
  const encrypted =
    stored.startsWith('$ba$') || (stored.length % 2 === 0 && /^[0-9a-f]+$/i.test(stored));
  if (!encrypted) return stored;
  try {
    return await symmetricDecrypt({ key: secret, data: stored });
  } catch {
    return null;
  }
}

const drizzleSecurityEventStore: DocketSecurityEventStore = {
  async claimEvent({ providerId, jti, eventTypes, receivedAtMs, expiresAtMs }) {
    const receivedAt = new Date(receivedAtMs);
    const expiresAt = new Date(expiresAtMs);
    await db.delete(securityEventDedup).where(lt(securityEventDedup.expiresAt, receivedAt));
    const inserted = await db
      .insert(securityEventDedup)
      .values({
        providerId,
        jti,
        eventTypes: eventTypes.join(','),
        receivedAt,
        expiresAt,
      })
      .onConflictDoNothing({ target: [securityEventDedup.providerId, securityEventDedup.jti] })
      .returning({ jti: securityEventDedup.jti });
    return inserted.length > 0;
  },

  async releaseEvent(providerId, jti) {
    await db
      .delete(securityEventDedup)
      .where(and(eq(securityEventDedup.providerId, providerId), eq(securityEventDedup.jti, jti)));
  },

  async findProviderAccountsBySubject(providerId, providerSubject) {
    return db
      .select({ id: account.id, userId: account.userId })
      .from(account)
      .where(and(eq(account.providerId, providerId), eq(account.accountId, providerSubject)));
  },

  async listProviderRefreshTokens(providerId) {
    const rows = await db
      .select({
        id: account.id,
        userId: account.userId,
        accountId: account.accountId,
        refreshToken: account.refreshToken,
      })
      .from(account)
      .where(and(eq(account.providerId, providerId), isNotNull(account.refreshToken)));
    const readable: DocketSecurityEventRefreshTokenRow[] = [];
    for (const row of rows) {
      if (!row.refreshToken) continue;
      const refreshToken = await readStoredRefreshToken(
        row.refreshToken,
        apiEnv.BETTER_AUTH_SECRET,
      );
      if (refreshToken) readable.push({ ...row, refreshToken });
    }
    return readable;
  },

  async revokeUserSessions(userId, now) {
    await db.delete(session).where(eq(session.userId, userId));
    await db
      .update(oauthRefreshToken)
      .set({ revoked: now })
      .where(and(eq(oauthRefreshToken.userId, userId), isNull(oauthRefreshToken.revoked)));
    await db.delete(oauthAccessToken).where(eq(oauthAccessToken.userId, userId));
  },

  async clearProviderAccountTokens(accountRowId, now) {
    await db
      .update(account)
      .set({
        accessToken: null,
        refreshToken: null,
        idToken: null,
        accessTokenExpiresAt: null,
        refreshTokenExpiresAt: null,
        updatedAt: now,
      })
      .where(eq(account.id, accountRowId));
  },

  async demoteProviderIntegrations(providerId, userId, providerSubject, now) {
    const connectors = CONNECTORS_BY_PROVIDER[providerId];
    if (!connectors || connectors.length === 0) return;
    const ownerActors = await db
      .select({ id: actor.id })
      .from(actor)
      .where(eq(actor.userId, userId));
    if (ownerActors.length === 0) return;
    await db
      .update(integration)
      .set({
        status: 'error',
        lastError: 'Your provider revoked access for this connection. Reconnect to resume syncing.',
        lastErrorAt: now,
        syncStartedAt: null,
      })
      .where(
        and(
          inArray(
            integration.createdBy,
            ownerActors.map((row) => row.id),
          ),
          inArray(integration.provider, [...connectors]),
          eq(integration.externalAccountId, providerSubject),
        ),
      );
  },

  async setProviderSignInDisabled(providerId, providerSubject, disabled, reason, now) {
    await db
      .insert(identityProviderSecurityState)
      .values({
        providerId,
        providerSubject,
        signinDisabled: disabled,
        disabledReason: disabled ? reason : null,
        disabledAt: disabled ? now : null,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [
          identityProviderSecurityState.providerId,
          identityProviderSecurityState.providerSubject,
        ],
        set: {
          signinDisabled: disabled,
          disabledReason: disabled ? reason : null,
          disabledAt: disabled ? now : null,
          updatedAt: now,
        },
      });
  },
};

export async function isProviderIdentityDisabled(
  providerId: string,
  providerSubject: string,
): Promise<boolean> {
  const [row] = await db
    .select({ disabled: identityProviderSecurityState.signinDisabled })
    .from(identityProviderSecurityState)
    .where(
      and(
        eq(identityProviderSecurityState.providerId, providerId),
        eq(identityProviderSecurityState.providerSubject, providerSubject),
      ),
    )
    .limit(1);
  return row?.disabled === true;
}

export async function isUserProviderDisabled(userId: string, providerId: string): Promise<boolean> {
  const [row] = await db
    .select({ subject: identityProviderSecurityState.providerSubject })
    .from(account)
    .innerJoin(
      identityProviderSecurityState,
      and(
        eq(identityProviderSecurityState.providerId, account.providerId),
        eq(identityProviderSecurityState.providerSubject, account.accountId),
      ),
    )
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, providerId),
        eq(identityProviderSecurityState.signinDisabled, true),
      ),
    )
    .limit(1);
  return row !== undefined;
}

export interface DocketSecurityEventOptions {
  verifier?: SecurityEventTokenVerifier;
  store?: DocketSecurityEventStore;
  now?: () => number;
}

export async function handleDocketSecurityEvent(
  providerId: string,
  request: Request,
  env: DocketSecurityEventEnv,
  options: DocketSecurityEventOptions = {},
): Promise<Response> {
  const resolved = resolveProviderConfig(providerId, env);
  if (!resolved) {
    return new Response(
      JSON.stringify({
        err: 'unknown_provider',
        description: 'Unsupported security-event provider.',
      }),
      { status: 404, headers: { 'content-type': 'application/json; charset=utf-8' } },
    );
  }

  const { profile, audiences } = resolved;
  const nowFn = options.now ?? (() => Date.now());
  const store = options.store ?? drizzleSecurityEventStore;
  const verifier =
    options.verifier ?? (audiences.length > 0 ? sharedVerifier(profile, audiences) : undefined);

  const claimed: string[] = [];
  try {
    return await handleSecurityEventRequest(request, {
      profile,
      audiences,
      ...(verifier ? { verifier } : {}),
      now: nowFn,
      dedupStore: {
        claimEvent: async (record) => {
          const isNew = await store.claimEvent(record);
          if (isNew) claimed.push(record.jti);
          return isNew;
        },
      },
      handlers: buildHandlers(store, nowFn),
    });
  } catch (error) {
    for (const jti of claimed) await store.releaseEvent(providerId, jti);
    throw error;
  }
}

interface ResolvedProviderConfig {
  profile: SecurityEventProviderProfile;
  audiences: string[];
}

function resolveProviderConfig(
  providerId: string,
  env: DocketSecurityEventEnv,
): ResolvedProviderConfig | null {
  if (providerId === GOOGLE_RISC_PROVIDER_ID) {
    return {
      profile: GOOGLE_RISC_PROFILE,
      audiences: parseSecurityEventAudiences(env.GOOGLE_RISC_CLIENT_IDS, env.GOOGLE_CLIENT_ID),
    };
  }
  return null;
}

async function revokeTokensAndDemote(
  store: DocketSecurityEventStore,
  providerId: string,
  subject: string,
  now: Date,
  revokeSessions: boolean,
): Promise<void> {
  const accounts = await store.findProviderAccountsBySubject(providerId, subject);
  for (const acc of accounts) {
    if (revokeSessions) {
      await store.revokeUserSessions(acc.userId, now);
    }
    await store.clearProviderAccountTokens(acc.id, now);
    await store.demoteProviderIntegrations(providerId, acc.userId, subject, now);
  }
}

async function handleTokenRevoked(
  store: DocketSecurityEventStore,
  providerId: string,
  tokenSubject: SecurityEventTokenSubject,
  matchToken: (stored: string, subject: SecurityEventTokenSubject) => Promise<boolean>,
  now: Date,
): Promise<void> {
  const rows = await store.listProviderRefreshTokens(providerId);
  for (const row of rows) {
    if (await matchToken(row.refreshToken, tokenSubject)) {
      await store.clearProviderAccountTokens(row.id, now);
      await store.demoteProviderIntegrations(providerId, row.userId, row.accountId, now);
    }
  }
}

/** What Docket does for each verified event: sign people out, drop tokens, or hold a sign-in. */
function buildHandlers(
  store: DocketSecurityEventStore,
  nowFn: () => number,
): SecurityEventHandlers {
  return {
    onSessionsRevoked: async ({ providerId: pid, subject }) => {
      const now = new Date(nowFn());
      const accounts = await store.findProviderAccountsBySubject(pid, subject);
      for (const acc of accounts) {
        await store.revokeUserSessions(acc.userId, now);
      }
    },
    onTokensRevoked: async ({ providerId: pid, subject }) => {
      await revokeTokensAndDemote(store, pid, subject, new Date(nowFn()), true);
    },
    onTokenRevoked: async (ctx) => {
      await handleTokenRevoked(
        store,
        ctx.providerId,
        ctx.tokenSubject,
        (stored, subject) => ctx.matchToken(stored, subject),
        new Date(nowFn()),
      );
    },
    onAccountDisabled: async ({ providerId: pid, subject, reason }) => {
      const now = new Date(nowFn());
      await store.setProviderSignInDisabled(pid, subject, true, reason ?? null, now);
      if (reason === 'hijacking' || !reason) {
        await revokeTokensAndDemote(store, pid, subject, now, true);
      } else {
        console.warn('[security-events] account-disabled', { providerId: pid, reason });
      }
    },
    onAccountEnabled: async ({ providerId: pid, subject }) => {
      await store.setProviderSignInDisabled(pid, subject, false, null, new Date(nowFn()));
    },
    onCredentialChangeRequired: async ({ providerId: pid, subject }) => {
      const now = new Date(nowFn());
      console.warn('[security-events] credential-change-required', { providerId: pid });
      const accounts = await store.findProviderAccountsBySubject(pid, subject);
      for (const acc of accounts) {
        await store.revokeUserSessions(acc.userId, now);
      }
    },
    onVerification: async ({ providerId: pid, jti, state }) => {
      console.info('[security-events] verification', {
        providerId: pid,
        jti,
        state: state ?? null,
      });
    },
  };
}
