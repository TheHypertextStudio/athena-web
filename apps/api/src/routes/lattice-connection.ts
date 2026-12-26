/**
 * `@docket/api` — loading, sealing and refreshing one person's Lovelace Lattice grant.
 *
 * @remarks
 * Everything that touches the `lattice_connection` / `lattice_credential` pair lives here so the
 * REST surface, the OAuth callback and the agent loop all read the grant through one code path.
 * That matters because the interesting logic — refresh a nearly-expired token, and *persist* the
 * refreshed one — is easy to get subtly wrong twice if it is written twice.
 *
 * Two rules hold everywhere below:
 *
 * 1. **Owner-matched or nothing.** Every query is keyed by `ownerUserId`. There is no code path
 *    that loads a connection by id alone.
 * 2. **Codes, never provider prose.** Failures resolve to a `LatticeUnavailableReason`, which the
 *    web layer owns copy for. An issuer's `error_description` is recorded for operators only.
 */
import { db, latticeConnection, latticeCredential } from '@docket/db';
import {
  LatticeUnavailableError,
  LatticeOAuthError,
  deviceUnavailableReason,
  latticeCredentialNeedsRefresh,
  latticeRenewalMustWait,
  listLatticeDevices,
  parseLatticeCredential,
  refreshLatticeCredential,
  withFailedLatticeRenewal,
  type LatticeCredentialRecord,
  type LatticeGatewayContext,
  type LatticeOAuthClientConfig,
  type LatticeUnavailableReason,
  type StoredLatticeCredential,
} from '@docket/integrations';
import { and, eq, lt } from 'drizzle-orm';

import { env } from '../env';
import { ConflictError, CredentialReauthRequiredError } from '../error';
import { credentialSealingConfigured, sealCredential, unsealCredential } from '../lib/credentials';

/** A stored Lattice connection row. */
export type LatticeConnectionRow = typeof latticeConnection.$inferSelect;

/**
 * Whether this deployment can offer Lattice at all.
 *
 * @remarks
 * Without a registered OAuth client there is no consent screen to send anyone to, so the settings
 * surface must render "unavailable" rather than a Connect button that dead-ends.
 *
 * @returns True when a Lovelace OAuth client id is configured.
 */
export function latticeConfigured(): boolean {
  const hasClientId =
    typeof env.LATTICE_CLIENT_ID === 'string' && env.LATTICE_CLIENT_ID.trim().length > 0;
  // Starting a flow stores a sealed PKCE verifier, so a deployment without a
  // sealing key cannot offer Lattice however complete its OAuth client is.
  return (
    hasClientId &&
    Boolean(env.LATTICE_ACCOUNTS_ISSUER && env.LATTICE_GATEWAY_URL) &&
    credentialSealingConfigured()
  );
}

/** The callback Lovelace returns the browser to; must match the registered redirect URI. */
export function latticeRedirectUri(): string {
  return `${env.API_URL}/internal/integrations/lattice/callback`;
}

/**
 * Build the OAuth client config for this deployment.
 *
 * @returns The issuer, client identity and redirect URI to run a flow with.
 * @throws {LatticeUnavailableError} With reason `not_connected` when no client id is configured.
 */
export function latticeOAuthConfig(): LatticeOAuthClientConfig {
  const clientId = env.LATTICE_CLIENT_ID;
  const issuer = env.LATTICE_ACCOUNTS_ISSUER;
  const gatewayUrl = env.LATTICE_GATEWAY_URL;
  if (!clientId || !issuer || !gatewayUrl) {
    throw new LatticeUnavailableError('not_connected', 'Lattice OAuth configuration is incomplete');
  }
  return {
    issuer,
    clientId,
    ...(env.LATTICE_LEGACY_CLIENT_ID ? { legacyClientId: env.LATTICE_LEGACY_CLIENT_ID } : {}),
    ...(env.LATTICE_CLIENT_SECRET ? { clientSecret: env.LATTICE_CLIENT_SECRET } : {}),
    redirectUri: latticeRedirectUri(),
    resource: env.LATTICE_RESOURCE_URL ?? gatewayUrl,
  };
}

/**
 * Load one person's connection row.
 *
 * @param ownerUserId - The authenticated Better Auth user.
 * @returns Their connection, or `null` when they have never connected.
 */
export async function loadLatticeConnection(
  ownerUserId: string,
): Promise<LatticeConnectionRow | null> {
  const [row] = await db
    .select()
    .from(latticeConnection)
    .where(eq(latticeConnection.ownerUserId, ownerUserId))
    .limit(1);
  return row ?? null;
}

/**
 * Record a failure against a connection using a stable code.
 *
 * @remarks
 * `authorization_expired` and `insufficient_scopes` also flip `status` to `error`, so the person
 * knows to reconnect. They do not switch Athena back to a cloud model: only the owner can turn
 * off an enabled personal runtime. A sleeping laptop is recorded but left connected.
 *
 * @param ownerUserId - The connection's owner.
 * @param reason - The stable reason code.
 */
export async function recordLatticeFailure(
  ownerUserId: string,
  reason: LatticeUnavailableReason,
): Promise<void> {
  const terminal = reason === 'authorization_expired' || reason === 'insufficient_scopes';
  await db
    .update(latticeConnection)
    .set({
      lastFailureReason: reason,
      lastFailureAt: new Date(),
      ...(terminal ? { status: 'error' as const } : {}),
    })
    .where(eq(latticeConnection.ownerUserId, ownerUserId));
}

/**
 * Clear an older failure after the selected personal runtime answers.
 *
 * A later failure or authorization change wins over a delayed successful response. A failure
 * recorded in the same millisecond as the request began is conservatively retained.
 *
 * @param ownerUserId - The connection's owner.
 * @param deviceId - The runtime that answered.
 * @param requestStartedAt - The instant before the gateway request began.
 */
export async function recordLatticeSuccess(
  ownerUserId: string,
  deviceId: string,
  requestStartedAt: Date,
): Promise<void> {
  await db
    .update(latticeConnection)
    .set({ lastFailureReason: null, lastFailureAt: null })
    .where(
      and(
        eq(latticeConnection.ownerUserId, ownerUserId),
        eq(latticeConnection.deviceId, deviceId),
        eq(latticeConnection.status, 'connected'),
        eq(latticeConnection.enabled, true),
        lt(latticeConnection.lastFailureAt, requestStartedAt),
      ),
    );
}

/** Persist a credential record against an owner-matched connection. */
export async function storeLatticeCredential(
  connectionId: string,
  ownerUserId: string,
  credential: unknown,
): Promise<void> {
  const ciphertext = sealCredential(JSON.stringify(credential));
  const [existing] = await db
    .select({ id: latticeCredential.id })
    .from(latticeCredential)
    .where(
      and(
        eq(latticeCredential.connectionId, connectionId),
        eq(latticeCredential.ownerUserId, ownerUserId),
      ),
    )
    .limit(1);
  if (existing) {
    await db
      .update(latticeCredential)
      .set({ ciphertext })
      .where(eq(latticeCredential.id, existing.id));
    return;
  }
  await db.insert(latticeCredential).values({ connectionId, ownerUserId, ciphertext });
}

/**
 * Load whatever credential is sealed against an owner-matched connection.
 *
 * @remarks
 * Returns the pending PKCE state as readily as an approved grant, because the OAuth callback has
 * to be able to tell the two apart: a pending kind means "complete this exchange", an approved
 * kind means "this is a replay, do nothing".
 *
 * @param connectionId - The connection the credential belongs to.
 * @param ownerUserId - The connection's owner.
 * @returns The stored credential, or `null` when there is none.
 */
export async function loadStoredLatticeCredential(
  connectionId: string,
  ownerUserId: string,
): Promise<StoredLatticeCredential | null> {
  const [row] = await db
    .select({ ciphertext: latticeCredential.ciphertext })
    .from(latticeCredential)
    .where(
      and(
        eq(latticeCredential.connectionId, connectionId),
        eq(latticeCredential.ownerUserId, ownerUserId),
      ),
    )
    .limit(1);
  return row?.ciphertext ? parseLatticeCredential(unsealCredential(row.ciphertext)) : null;
}

/** What came of renewing a stored grant: a usable credential, or the failure to report. */
type RenewalOutcome =
  | { readonly renewed: true; readonly credential: LatticeCredentialRecord }
  | { readonly renewed: false; readonly failure: Error };

/** Whether the issuer ended the grant, so only the person's consent can bring it back. */
function grantHasEnded(cause: unknown): boolean {
  return cause instanceof LatticeOAuthError && cause.code === 'invalid_grant';
}

/**
 * Renew the stored grant while holding its row, or say why it was not renewed.
 *
 * A failure is returned rather than thrown so the wait it adds is committed with the transaction.
 */
async function renewStoredGrant(connection: LatticeConnectionRow): Promise<RenewalOutcome> {
  return await db.transaction(async (tx) => {
    // Refresh tokens rotate. Lock and re-read the stored grant so concurrent requests, including
    // requests handled by another API instance, cannot both redeem the same token.
    const [row] = await tx
      .select({ id: latticeCredential.id, ciphertext: latticeCredential.ciphertext })
      .from(latticeCredential)
      .where(
        and(
          eq(latticeCredential.connectionId, connection.id),
          eq(latticeCredential.ownerUserId, connection.ownerUserId),
        ),
      )
      .for('update')
      .limit(1);
    const current = row?.ciphertext
      ? parseLatticeCredential(unsealCredential(row.ciphertext))
      : null;
    if (!row || current?.kind !== 'lattice_oauth') {
      throw new LatticeUnavailableError('not_connected', 'no approved Lattice grant is stored');
    }
    if (!latticeCredentialNeedsRefresh(current)) return { renewed: true, credential: current };
    if (latticeRenewalMustWait(current)) {
      return {
        renewed: false,
        failure: new LatticeUnavailableError(
          'gateway_error',
          'waiting to renew the Lattice grant after repeated failures',
        ),
      };
    }

    const store = async (credential: LatticeCredentialRecord): Promise<void> => {
      await tx
        .update(latticeCredential)
        .set({ ciphertext: sealCredential(JSON.stringify(credential)) })
        .where(eq(latticeCredential.id, row.id));
    };
    try {
      const refreshed = await refreshLatticeCredential(latticeOAuthConfig(), current);
      await store(refreshed);
      return { renewed: true, credential: refreshed };
    } catch (cause) {
      if (!(cause instanceof LatticeOAuthError) || grantHasEnded(cause)) throw cause;
      await store(withFailedLatticeRenewal(current));
      return { renewed: false, failure: cause };
    }
  });
}

/**
 * Load the person's approved credential, refreshing it first when it is near expiry.
 *
 * @remarks
 * The refreshed credential is written back before it is returned. Skipping that write is the
 * classic version of this bug: every turn would refresh, the issuer would rotate the refresh token
 * each time, and the stored one would go stale within a request or two.
 *
 * When renewals keep failing, each failure makes the next attempt wait longer, up to 15 minutes.
 * Calls made during that wait fail with `gateway_error` without contacting the issuer. A new
 * connection or a successful renewal clears the wait.
 *
 * @param connection - The owner-matched connection row.
 * @returns The usable credential.
 * @throws {LatticeUnavailableError} `not_connected` when there is no approved grant,
 * `authorization_expired` when its refresh token is invalid or the stored grant cannot be unsealed
 * (both also mark the connection for reconnecting), or `gateway_error` for a retryable
 * token-endpoint or database failure.
 */
export async function loadUsableLatticeCredential(
  connection: LatticeConnectionRow,
): Promise<LatticeCredentialRecord> {
  try {
    const parsed = await loadStoredLatticeCredential(connection.id, connection.ownerUserId);
    if (parsed?.kind !== 'lattice_oauth') {
      throw new LatticeUnavailableError('not_connected', 'no approved Lattice grant is stored');
    }
    if (!latticeCredentialNeedsRefresh(parsed)) return parsed;

    const outcome = await renewStoredGrant(connection);
    if (!outcome.renewed) throw outcome.failure;
    return outcome.credential;
  } catch (cause) {
    // A deployment with no sealing key is a setup fault that signing in again cannot fix.
    if (cause instanceof LatticeUnavailableError || cause instanceof ConflictError) throw cause;
    // A revoked refresh token, or a grant sealed under a key this deployment no longer has, requires
    // consent again. Transport, provider, and database errors can recover, so leave the approved
    // grant in place and report a retryable gateway failure.
    const needsConsent = cause instanceof CredentialReauthRequiredError || grantHasEnded(cause);
    const reason = needsConsent ? 'authorization_expired' : 'gateway_error';
    // Scheduled work has no person watching it, so the connection itself has to say what is wrong.
    if (needsConsent) await recordLatticeFailure(connection.ownerUserId, reason);
    throw new LatticeUnavailableError(
      reason,
      cause instanceof Error ? cause.message : 'Lattice token refresh failed',
    );
  }
}

/**
 * Build the gateway context for one person.
 *
 * @param connection - The owner-matched connection row.
 * @returns The access token and gateway target to call with.
 * @throws {LatticeUnavailableError} When no usable grant exists.
 */
export async function latticeGatewayContext(
  connection: LatticeConnectionRow,
): Promise<LatticeGatewayContext & { readonly baseUrl: string }> {
  const credential = await loadUsableLatticeCredential(connection);
  const baseUrl = env.LATTICE_GATEWAY_URL;
  if (!baseUrl) {
    throw new LatticeUnavailableError('not_connected', 'Lattice gateway URL is not configured');
  }
  return {
    accessToken: credential.accessToken,
    baseUrl,
  };
}

/**
 * Point Athena at one of the owner's devices, after checking the live account for it.
 *
 * @remarks
 * Selecting a device the account does not have would leave a connection that fails every turn, so
 * the stored choice only changes once the gateway has confirmed the device.
 *
 * @param connection - The owner-matched connection row.
 * @param deviceId - The device to use.
 * @param enabled - Whether Athena's work runs on it from now on.
 * @param mustBeReady - Refuse a device that could not take work right now.
 * @returns The updated connection.
 * @throws {LatticeUnavailableError} `device_missing` when the account does not have the device, the
 * device's own reason when `mustBeReady` rules it out, or any reason the gateway could not be read.
 */
export async function pointAtLatticeDevice(
  connection: LatticeConnectionRow,
  deviceId: string,
  enabled: boolean,
  mustBeReady = false,
): Promise<LatticeConnectionRow> {
  const devices = await listLatticeDevices(await latticeGatewayContext(connection));
  const device = devices.find((candidate) => candidate.id === deviceId);
  if (!device) throw new LatticeUnavailableError('device_missing');
  const refusal = mustBeReady ? deviceUnavailableReason(device.status) : null;
  if (refusal) throw new LatticeUnavailableError(refusal);
  const [updated] = await db
    .update(latticeConnection)
    .set({
      accountId: device.accountId,
      deviceId: device.id,
      deviceName: device.name,
      deviceStatus: device.status,
      enabled,
      status: 'connected',
      lastFailureReason: null,
      lastFailureAt: null,
      lastVerifiedAt: new Date(),
    })
    .where(eq(latticeConnection.id, connection.id))
    .returning();
  /* v8 ignore next -- @preserve defensive: the row was just loaded and connections are never deleted */
  return updated ?? connection;
}
