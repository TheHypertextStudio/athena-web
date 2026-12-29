import { account, actor, db, integration } from '@docket/db';
import type { task } from '@docket/db';
import { getLinkedAccountAccessToken } from '@docket/auth';
import type { IdentityOut, IdentityProvider } from '@docket/identity-access/identity-contract';
import type { IntegrationCreate, IntegrationOut } from '@docket/connections/integration-contract';
import type { TaskOut } from '@docket/work/task-model';
import {
  CONNECTOR_PROVIDER_IDS,
  DIRECTORY_PROVIDER_IDS,
  PROVIDER_CATALOG,
  WEBHOOK_PROVIDER_IDS,
  connectorIdentityProvider,
  type DirectoryProviderId,
  type WebhookProviderId,
} from '@docket/connections/provider-catalog-contract';
import { IdentityProvider as IdentityProviderSchema } from '@docket/identity-access/identity-contract';
import {
  SyncFailureKind,
  type IntegrationDirectoryProvider,
} from '@docket/connections/integration-contract';
import { parseOAuthScopes } from '@docket/identity-access/google-oauth-contract';
import type { ConnectorProvider } from '@docket/integrations';
import { WRITE_BACK_CAPABLE_PROVIDERS } from '@docket/integrations';
import { and, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';

import { buildConnector } from '../container';
import { env } from '../env';
import { decodeIdTokenClaims } from '../lib/id-token';
import { toOut as serializeTask } from './task-helpers';

/** IntegrationRow is the selected database row shape consumed by these API route serializers. */
export type IntegrationRow = typeof integration.$inferSelect;
/** TaskRow is the selected database row shape consumed by these API route serializers. */
export type TaskRow = typeof task.$inferSelect;

/** The providers the {@link Connector} port can import from. */
export const CONNECTOR_PROVIDERS: readonly ConnectorProvider[] = [...CONNECTOR_PROVIDER_IDS];

/**
 * Connectors whose `integration.writeBack` DEFAULTS ON at connect when the caller doesn't specify.
 *
 * @remarks
 * Re-exports the boundary manifest (`WRITE_BACK_CAPABLE_PROVIDERS`) so capability
 * membership has one source of truth for the generic task-push seam. Linear writes through its
 * separate work-graph client, so it does not join that manifest. Linear also stays read-only by
 * default even though new OAuth grants request `write`: the person must opt into write-back and
 * native task publication after configuring the intended team mapping. The verify/PATCH gates
 * still check the row's actual `writeBack` flag and the selected identity's current scope.
 */
export const WRITE_BACK_PROVIDERS: ReadonlySet<string> = WRITE_BACK_CAPABLE_PROVIDERS;

/**
 * Every provider the connect wizard can offer.
 */
export const DIRECTORY_PROVIDERS: readonly DirectoryProviderId[] = [...DIRECTORY_PROVIDER_IDS];

/**
 * The connect-wizard directory entry for each connectable provider.
 *
 * @remarks
 * Keyed off {@link DIRECTORY_PROVIDERS}: a Migration pattern *replaces* a tool, a Connector
 * pattern *complements* one.
 */
export const PROVIDER_DIRECTORY: Readonly<
  Record<DirectoryProviderId, Omit<IntegrationDirectoryProvider, 'provider' | 'syncable'>>
> = Object.fromEntries(
  DIRECTORY_PROVIDERS.map((provider) => {
    const entry = PROVIDER_CATALOG[provider];
    return [
      provider,
      {
        name: entry.name,
        pattern: entry.pattern,
        roles: [...entry.roles],
        category: entry.category,
        migratable: entry.migratable,
      },
    ];
  }),
) as Record<DirectoryProviderId, Omit<IntegrationDirectoryProvider, 'provider' | 'syncable'>>;

/**
 * Resolve normalized write fields for `POST /` on the integrations router.
 *
 * @remarks
 * One-time migrations default to `syncMode: 'import'` and `writeBack: false` even for providers
 * in {@link WRITE_BACK_PROVIDERS} (such as Google Tasks).
 */
export function resolveIntegrationCreateFields(
  body: IntegrationCreate,
  externalAccountId: string | undefined,
): Partial<typeof integration.$inferInsert> {
  const isMigration = body.pattern === 'migration';
  const writeBack =
    body.writeBack ?? (isMigration ? false : WRITE_BACK_PROVIDERS.has(body.provider));
  const syncMode = body.syncMode ?? (isMigration ? 'import' : undefined);
  return {
    ...(body.roles !== undefined ? { roles: body.roles } : {}),
    ...(body.config !== undefined ? { config: body.config } : {}),
    ...(syncMode !== undefined ? { syncMode } : {}),
    ...(externalAccountId !== undefined ? { externalAccountId } : {}),
    writeBack,
  };
}

/** Narrow a stored integration `provider` string to a {@link ConnectorProvider}. */
export function asConnectorProvider(provider: string): ConnectorProvider | null {
  return CONNECTOR_PROVIDERS.find((p) => p === provider) ?? null;
}

/** Every webhook-backed provider accepted by the inbound event routes. */
export const OBSERVER_PROVIDERS: readonly WebhookProviderId[] = [...WEBHOOK_PROVIDER_IDS];

/** Narrow a stored integration/event `provider` string to an {@link ObserverProvider}. */
export function asObserverProvider(provider: string): WebhookProviderId | null {
  return OBSERVER_PROVIDERS.find((p) => p === provider) ?? null;
}

/**
 * Map a {@link ConnectorProvider} to the Better Auth social `providerId` whose stored
 * `access_token` is used to call that provider's API.
 *
 * @remarks
 * All three Google products share the same OAuth grant (one `google` account row);
 * GitHub and Linear each have their own.
 */
export function socialProviderId(provider: ConnectorProvider): string {
  return connectorIdentityProvider(provider);
}

/**
 * Resolve and validate the exact linked identity selected for a connector.
 *
 * @remarks
 * Production integrations must never accept an arbitrary provider account id from the client:
 * the id has to be one of the acting user's Better Auth account rows. When the client omits an id,
 * the user's single matching account is selected automatically (preserving onboarding); several
 * matches require an explicit selection. Local/test actors used by the deterministic mock harness
 * may not have a backing user, so that environment retains the legacy nullable fixture flow.
 */
export async function resolveActorConnectorIdentity(
  actorId: string,
  provider: ConnectorProvider,
  externalAccountId?: string,
): Promise<string | null> {
  const [owner] = await db
    .select({ userId: actor.userId })
    .from(actor)
    .where(eq(actor.id, actorId))
    .limit(1);
  if (!owner?.userId) {
    if (env.APP_MODE === 'local' || env.APP_MODE === 'test') return externalAccountId ?? null;
    throw new Error('The acting user has no linked sign-in identity.');
  }
  const linked = await db
    .select({ accountId: account.accountId })
    .from(account)
    .where(
      and(eq(account.userId, owner.userId), eq(account.providerId, socialProviderId(provider))),
    );
  if (externalAccountId) {
    if (!linked.some((candidate) => candidate.accountId === externalAccountId)) {
      throw new Error('The selected provider account is not linked to this user.');
    }
    return externalAccountId;
  }
  if (linked.length === 1 && linked[0]) return linked[0].accountId;
  if (linked.length > 1)
    throw new Error(`Choose which ${socialProviderId(provider)} account to use.`);
  throw new Error(`Link a ${socialProviderId(provider)} account before creating this connection.`);
}

/**
 * The outcome of resolving a connector's OAuth access token.
 *
 * @remarks
 * A discriminated result instead of `string | null`: a `null` token previously could not
 * distinguish "never signed in" from "token expired and refresh failed", so the UI/scheduler
 * could not pick the right remediation or message. `needs_reauth` carries a user-facing reason
 * the caller persists as `lastError` and (for background runs) notifies on.
 */
export type ConnectorTokenResult =
  | { readonly ok: true; readonly token: string }
  | {
      readonly ok: false;
      readonly reason: 'needs_reauth' | 'account_selection_required';
      readonly message: string;
    };

/**
 * Fetch a (possibly refreshed) OAuth access token for a `(providerId, userId)` pair.
 *
 * @remarks
 * Isolated as an injectable seam so {@link resolveLiveConnectorToken} can be exercised in
 * tests without a real Better Auth instance or network — the default delegates to
 * `getLinkedAccountAccessToken`, which transparently refreshes an expired token via the stored
 * refresh token.
 */
export type AccessTokenFetcher = (input: {
  readonly providerId: string;
  readonly userId: string;
  /**
   * The provider account to fetch the token for, disambiguating when a user has linked multiple
   * accounts of the same provider (e.g. several Google accounts). Omitted ⇒ the user's single
   * grant for that provider.
   */
  readonly accountId?: string;
}) => Promise<{ readonly accessToken?: string | null }>;

/** The production {@link AccessTokenFetcher}: Better Auth's server-side token endpoint. */
// Looked up per call, so loading this module never reads `@docket/auth`'s exports.
const defaultAccessTokenFetcher: AccessTokenFetcher = (input) => getLinkedAccountAccessToken(input);

/**
 * Resolve a fresh OAuth access token for a connector provider on behalf of an Actor —
 * the live path, with NO env-mode short-circuit (see {@link resolveConnectorToken}).
 *
 * @remarks
 * Resolves the Actor's global Better Auth `user` (an Actor id is NOT a user id — the prior
 * code compared the two id spaces directly, so it never matched in production), then asks the
 * {@link AccessTokenFetcher} for the access token. The default fetcher transparently REFRESHES
 * an expired token via the stored refresh token — essential for background syncs that run while
 * nobody is signed in. Any failure (no linked account, revoked grant, refresh failure) becomes
 * a single `needs_reauth` outcome with a "Sign in with X" message, never a silent skip.
 *
 * @param actorId - The Actor whose linked provider grant should be used.
 * @param provider - The connector provider whose token is needed.
 * @param fetchAccessToken - Token fetcher; defaults to {@link defaultAccessTokenFetcher}.
 * @param externalAccountId - The bound provider account (e.g. Google `sub`) to disambiguate which
 *   of a user's same-provider grants to use; null/undefined ⇒ the single grant.
 */
export async function resolveLiveConnectorToken(
  actorId: string | null,
  provider: ConnectorProvider,
  fetchAccessToken: AccessTokenFetcher = defaultAccessTokenFetcher,
  externalAccountId?: string | null,
): Promise<ConnectorTokenResult> {
  const providerId = socialProviderId(provider);
  const needsReauth = {
    ok: false as const,
    reason: 'needs_reauth' as const,
    message: `Sign in with ${providerId} to reconnect this integration.`,
  };

  if (!actorId) return needsReauth;

  const rows = await db
    .select({ userId: actor.userId })
    .from(actor)
    .where(eq(actor.id, actorId))
    .limit(1);
  const userId = rows[0]?.userId;
  if (!userId) return needsReauth;

  const linked = await db
    .select({ accountId: account.accountId, scope: account.scope })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, providerId)));
  const selected = externalAccountId
    ? linked.find((row) => row.accountId === externalAccountId)
    : linked.length === 1
      ? linked[0]
      : null;
  if (externalAccountId && !selected) return needsReauth;
  if (!externalAccountId && linked.length > 1) {
    return {
      ok: false,
      reason: 'account_selection_required',
      message: `Choose which ${providerId} account this integration should use.`,
    };
  }
  if (!selected) return needsReauth;
  if (provider === 'linear' && !parseOAuthScopes(selected.scope).includes('write')) {
    return needsReauth;
  }

  try {
    const result = await fetchAccessToken({
      providerId,
      userId,
      accountId: selected.accountId,
    });
    if (!result.accessToken) return needsReauth;
    return { ok: true, token: result.accessToken };
  } catch {
    // getAccessToken throws when no account is linked or the refresh-token exchange fails —
    // both mean the user must re-authorize. Surfaced (never swallowed into a fake success).
    return needsReauth;
  }
}

/**
 * Resolve a fresh OAuth access token for a connector provider on behalf of an Actor.
 *
 * @remarks
 * In `APP_MODE=local`/`test` a sentinel `'mock'` token is returned immediately (no DB round
 * trip, no real credentials), and the API connector builder returns the mock connector anyway.
 * Otherwise this delegates to {@link resolveLiveConnectorToken}, which does the real Actor →
 * Better Auth `user` → access-token resolution (and refresh).
 *
 * @param actorId - The Actor whose linked provider grant should be used (e.g. the integration's
 *   `createdBy` for a background run, or the request actor for a manual one).
 * @param provider - The connector provider whose token is needed.
 * @param externalAccountId - The integration's bound provider account, threaded through so the
 *   correct grant is used when a user linked several accounts of the same provider.
 */
export async function resolveConnectorToken(
  actorId: string | null,
  provider: ConnectorProvider,
  externalAccountId?: string | null,
): Promise<ConnectorTokenResult> {
  const mode = env.APP_MODE;
  if (mode === 'local' || mode === 'test') return { ok: true, token: 'mock' };

  return resolveLiveConnectorToken(actorId, provider, defaultAccessTokenFetcher, externalAccountId);
}

/** The social providers a linked identity can belong to (mirrors Better Auth `socialProviders`). */
const IDENTITY_PROVIDERS: readonly IdentityProvider[] = [...IdentityProviderSchema.options];

/**
 * List the user's linked external identities across every supported provider (Google / GitHub /
 * Linear), each labeled by the email/name decoded from its stored OIDC id token when available.
 *
 * @remarks
 * Identities are user-scoped — the OAuth grant belongs to the Docket user, not an org. Only real,
 * linked `account` rows are returned: there is **no** synthetic/fabricated fallback, so an
 * unconfigured or unlinked provider simply contributes nothing and the UI renders an honest empty
 * state (never a placeholder that claims a connection nothing set up). Google supplies email/name/
 * picture via its OIDC `account.idToken` (decoded here, since it is not a column); GitHub/Linear
 * carry no id token, so those claims are null and the UI falls back to the provider name.
 *
 * @param userId - The Docket user whose linked identities to list.
 * @param database - Transaction-scoped reader for credential reachability checks.
 */
export async function linkedIdentities(
  userId: string,
  database: Pick<typeof db, 'select'> = db,
): Promise<IdentityOut[]> {
  const [rows, connections] = await Promise.all([
    database
      .select({
        accountId: account.accountId,
        providerId: account.providerId,
        idToken: account.idToken,
        accessToken: account.accessToken,
        refreshToken: account.refreshToken,
        scope: account.scope,
        createdAt: account.createdAt,
      })
      .from(account)
      .where(and(eq(account.userId, userId), inArray(account.providerId, [...IDENTITY_PROVIDERS]))),
    database
      .select({
        provider: integration.provider,
        externalAccountId: integration.externalAccountId,
      })
      .from(integration)
      .innerJoin(actor, eq(actor.id, integration.createdBy))
      .where(eq(actor.userId, userId)),
  ]);

  const connectionCounts = new Map<string, number>();
  for (const connection of connections) {
    if (!connection.externalAccountId) continue;
    const provider = asConnectorProvider(connection.provider);
    if (!provider) continue;
    const key = `${socialProviderId(provider)}:${connection.externalAccountId}`;
    connectionCounts.set(key, (connectionCounts.get(key) ?? 0) + 1);
  }

  return rows.map((row) => {
    const claims = decodeIdTokenClaims(row.idToken);
    const key = `${row.providerId}:${row.accountId}`;
    const scopes = parseOAuthScopes(row.scope);
    return {
      accountId: row.accountId,
      provider: row.providerId as IdentityProvider,
      email: claims.email,
      name: claims.name,
      picture: claims.picture,
      scopes,
      reauthorizationRequired:
        (row.accessToken === null && row.refreshToken === null) ||
        (row.providerId === 'linear' && !scopes.includes('write')),
      linkedAt: row.createdAt.toISOString(),
      connectionCount: connectionCounts.get(key) ?? 0,
    };
  });
}

/**
 * The user-facing reason a Linear write-back integration is blocked on scope.
 *
 * @remarks
 * Re-exported (not redefined) from `domain packages` — that package has no server-only runtime
 * deps, so `apps/web`'s `IntegrationConfigPanel` can import the same constant directly instead
 * of duplicating the string, while this module and `./integrations` keep importing it from here
 * unchanged. See the constant's own doc for the full remarks on where each side consumes it.
 */
export { LINEAR_WRITE_SCOPE_MESSAGE } from '@docket/connections/integration-contract';

/**
 * Whether the actor's linked Linear identity carries the `write` OAuth scope.
 *
 * @remarks
 * Two-way sync (`integration.writeBack`) requires the selected Linear account to carry `write`.
 * New grants request it, but legacy accounts may still carry only `read`. This reads the stored
 * grant through {@link linkedIdentities} and fails closed when the scope is absent. It deliberately
 * carries no `APP_MODE` short-circuit, so test and local fixtures exercise the same scope decision
 * as production.
 *
 * @param actorId - The actor whose linked Linear identity to check.
 */
export async function hasLinearWriteScope(
  actorId: string | null,
  externalAccountId?: string | null,
): Promise<boolean> {
  if (!actorId) return false;
  const rows = await db
    .select({ userId: actor.userId })
    .from(actor)
    .where(eq(actor.id, actorId))
    .limit(1);
  const userId = rows[0]?.userId;
  if (!userId) return false;
  const linear = (await linkedIdentities(userId)).find(
    (i) =>
      i.provider === 'linear' && (externalAccountId == null || i.accountId === externalAccountId),
  );
  return linear?.scopes.includes('write') ?? false;
}

/**
 * Resolve the display label (email) of the identity an integration is bound to.
 *
 * @remarks
 * Stamps `integration.connection.account` with the account's EMAIL at verify time — replacing the
 * old gtasks label which was a task-list *title* (a resource), conflating account with resource.
 * Reuses the Actor → Better Auth `user` mapping.
 *
 * @param actorId - The actor owning the integration.
 * @param externalAccountId - The bound Google `sub`, or null for a legacy single-account row.
 */
export async function resolveIdentityLabel(
  actorId: string | null,
  provider: ConnectorProvider,
  externalAccountId: string | null,
): Promise<string | undefined> {
  if (!actorId || !externalAccountId) return undefined;
  const rows = await db
    .select({ userId: actor.userId })
    .from(actor)
    .where(eq(actor.id, actorId))
    .limit(1);
  const userId = rows[0]?.userId;
  if (!userId) return undefined;
  const identityProvider = socialProviderId(provider);
  const match = (await linkedIdentities(userId)).find(
    (i) => i.provider === identityProvider && i.accountId === externalAccountId,
  );
  return match?.email ?? match?.name ?? undefined;
}

/**
 * Instantiate a per-request {@link Connector} bound to a specific provider and token.
 *
 * @remarks
 * Never uses the cached process singleton — the token is per-user. In `APP_MODE=local`/`test`
 * the env-mode check in {@link buildConnector} returns the mock connector.
 */
export function connectorFor(provider: ConnectorProvider, accessToken: string) {
  return buildConnector(provider, accessToken);
}

/** Serialize an integration row to its {@link IntegrationOut} representation. */
export function toOut(i: IntegrationRow): z.input<typeof IntegrationOut> {
  return {
    id: i.id,
    organizationId: i.organizationId,
    provider: i.provider,
    pattern: i.pattern,
    roles: i.roles,
    connection: i.connection,
    status: i.status,
    config: i.config,
    externalAccountId: i.externalAccountId,
    syncMode: i.syncMode,
    writeBack: i.writeBack,
    lastSyncStatus: i.lastSyncStatus,
    lastSyncedAt: i.lastSyncedAt?.toISOString() ?? null,
    lastError: i.lastError,
    lastErrorKind: SyncFailureKind.nullable().catch(null).parse(i.lastErrorKind),
    lastErrorAt: i.lastErrorAt?.toISOString() ?? null,
    syncCadenceMinutes: i.syncCadenceMinutes,
    createdAt: i.createdAt.toISOString(),
  };
}

/** Serialize a task row to its {@link TaskOut} representation. */
export function toTaskOut(t: TaskRow): z.input<typeof TaskOut> {
  return serializeTask(t, []);
}
