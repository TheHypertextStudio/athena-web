/**
 * Resolve credentialed external resources through their owning connector API.
 *
 * @remarks
 * A credentialed URL (Google Drive, Notion, etc.) must never be fetched over plain HTTP, and its
 * metadata must never be resolved with another human member's personal OAuth token. This module
 * checks for an active `connected` integration owned by the disclosing actor in the same workspace
 * before asking {@link ConnectorGateway} for a search handle, because local/test token resolvers
 * return mock tokens even when no integration row exists.
 */
import { and, eq } from 'drizzle-orm';
import type { ConnectorProviderId } from '@docket/connections/provider-catalog-contract';
import {
  resourceProviderById,
  type ResourceProvider,
  type ResourceProviderId,
} from '@docket/connections/resource-provider-contract';
import type { ExternalResource } from '@docket/integrations';
import { ConnectorError } from '@docket/integrations';

import { createConnectorGateway, type ConnectorGateway } from './connector-gateway';

/** How long resolved metadata is trusted before it is worth refetching. */
const FRESH_MS = 24 * 60 * 60 * 1000;

/** Give up after this many failed attempts; matches `unfurl-sweep.ts`. */
const MAX_ATTEMPTS = 5;

/** Default deadline for eager post-commit resolution so saving prose stays fast. */
export const EAGER_UNFURL_DEADLINE_MS = 1_500;

/** Subset of `external_resource` columns required to resolve one credentialed row. */
export interface CredentialedResourceRow {
  readonly id: string;
  readonly organizationId: string;
  readonly createdBy: string | null;
  readonly provider: ResourceProvider;
  readonly externalId: string | null;
  readonly unfurlAttempts: number;
  readonly unfurlStatus?:
    'pending' | 'ok' | 'forbidden' | 'requires_connection' | 'unsupported' | 'failed';
}

/** Options controlling how one credentialed resource row is resolved. */
export interface CredentialedUnfurlOptions {
  /** Override for the connector gateway in unit tests. */
  readonly gateway?: ConnectorGateway;
  /** Clock override for deterministic freshness timestamps. */
  readonly now?: Date;
  /** Maximum milliseconds to wait for `resolveResource` before timing out. */
  readonly deadlineMs?: number;
  /** Explicit retry backoff in milliseconds when a transient error occurs. */
  readonly backoffMs?: number;
}

/** Terminal or retryable outcome of resolving one credentialed resource row. */
export type CredentialedUnfurlOutcome = 'ok' | 'requires_connection' | 'forbidden' | 'failed';

/**
 * Map a resource provider id to the connector provider id whose adapter resolves its metadata.
 *
 * @param provider - The resource provider stored on `external_resource`.
 * @returns The matching connector provider id, or undefined when no adapter exists yet.
 */
export function connectorProviderForResource(
  provider: ResourceProviderId,
): ConnectorProviderId | undefined {
  if (provider === 'google_drive') return 'drive';
  if (provider === 'notion') return 'notion';
  return undefined;
}

/** Compute exponential backoff matching `unfurl-sweep.ts` and search index processing. */
function defaultBackoffMs(attempts: number): number {
  return Math.min(60_000, 1000 * 2 ** Math.max(0, attempts - 1));
}

/** Run `promise` with an optional deadline that clears its timer once settled. */
async function withDeadline<T>(promise: Promise<T>, deadlineMs: number | undefined): Promise<T> {
  if (deadlineMs === undefined) return promise;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_resolve, reject) => {
    timer = setTimeout(() => {
      const error = new Error('Credentialed resource resolution timed out');
      error.name = 'TimeoutError';
      reject(error);
    }, deadlineMs);
  });
  try {
    return await Promise.race([promise, timeout]);
  } finally {
    if (timer !== undefined) clearTimeout(timer);
  }
}

/** Look up the disclosing actor's own active connected integration for a provider. */
async function findDisclosingActorConnection(
  organizationId: string,
  createdBy: string,
  connectorProvider: ConnectorProviderId,
): Promise<{ readonly id: string } | undefined> {
  const schema = await import('@docket/db');
  const rows = await schema.db
    .select({ id: schema.integration.id })
    .from(schema.integration)
    .where(
      and(
        eq(schema.integration.organizationId, organizationId),
        eq(schema.integration.provider, connectorProvider),
        eq(schema.integration.status, 'connected'),
        eq(schema.integration.createdBy, createdBy),
      ),
    )
    .limit(1);
  return rows[0];
}

/** Park a row in `requires_connection` or `forbidden` and release any sweep lease. */
async function markUnresolved(
  id: string,
  status: 'requires_connection' | 'forbidden',
  now: Date,
  unfurlError: string | null = null,
): Promise<void> {
  const schema = await import('@docket/db');
  await schema.db
    .update(schema.externalResource)
    .set({
      unfurlStatus: status,
      unfurlError,
      unfurlLeaseToken: null,
      unfurlLeaseExpiresAt: null,
      fetchedAt: now,
    })
    .where(eq(schema.externalResource.id, id));
}

/** Persist resolved metadata returned by the provider adapter. */
async function saveResolvedMetadata(
  rowId: string,
  connectionId: string,
  resource: ExternalResource,
  now: Date,
): Promise<void> {
  const schema = await import('@docket/db');
  await schema.db
    .update(schema.externalResource)
    .set({
      unfurlStatus: 'ok',
      sourceIntegrationId: connectionId,
      title: resource.title,
      iconUrl: resource.iconUrl ?? null,
      mimeType: resource.mimeType ?? null,
      ownerLabel: resource.ownerLabel ?? null,
      resourceType: resource.resourceType,
      externalUpdatedAt: resource.modifiedAt ? new Date(resource.modifiedAt) : null,
      unfurlError: null,
      unfurlLeaseToken: null,
      unfurlLeaseExpiresAt: null,
      fetchedAt: now,
      staleAfter: new Date(now.getTime() + FRESH_MS),
    })
    .where(eq(schema.externalResource.id, rowId));
}

/** Map a thrown adapter error to the row status, retry schedule, and outcome. */
function failureReasonFor(err: unknown): string {
  if (err instanceof ConnectorError) return err.kind;
  return err instanceof Error && err.name === 'TimeoutError' ? 'timeout' : 'provider';
}

/** Persist the terminal or retryable failure outcome for one credentialed resolution attempt. */
async function recordCredentialedFailure(
  row: CredentialedResourceRow,
  err: unknown,
  now: Date,
  backoffOverride?: number,
): Promise<CredentialedUnfurlOutcome> {
  if (err instanceof ConnectorError && (err.status === 403 || err.status === 404)) {
    await markUnresolved(row.id, 'forbidden', now);
    return 'forbidden';
  }
  if (err instanceof ConnectorError && err.kind === 'auth') {
    await markUnresolved(row.id, 'requires_connection', now, err.kind);
    return 'requires_connection';
  }
  const exhausted = row.unfurlAttempts >= MAX_ATTEMPTS;
  const backoff = backoffOverride ?? defaultBackoffMs(row.unfurlAttempts);
  const schema = await import('@docket/db');
  await schema.db
    .update(schema.externalResource)
    .set({
      unfurlStatus: exhausted ? 'failed' : 'pending',
      unfurlError: failureReasonFor(err),
      unfurlAfter: new Date(now.getTime() + backoff),
      unfurlLeaseToken: null,
      unfurlLeaseExpiresAt: null,
    })
    .where(eq(schema.externalResource.id, row.id));
  return 'failed';
}

/** Check whether the disclosing actor can trigger eager credentialed resolution for `row`. */
function eligibleConnectorForEager(
  row: CredentialedResourceRow,
  actorId: string | null,
): ConnectorProviderId | undefined {
  if (actorId === null || row.provider === 'web' || row.externalId === null) return undefined;
  if (resourceProviderById(row.provider)?.resolution !== 'credentialed') return undefined;
  return connectorProviderForResource(row.provider);
}

/** Return true when `row` is still unresolved and eligible for re-authorization by a connected actor. */
function isRetryableStatus(row: CredentialedResourceRow): boolean {
  return (
    row.unfurlStatus === 'requires_connection' ||
    row.unfurlStatus === 'forbidden' ||
    (row.unfurlStatus === 'pending' && row.createdBy === null)
  );
}

/**
 * Resolve one credentialed `external_resource` row using only its disclosing actor's credential.
 *
 * @param row - The stored resource row to resolve.
 * @param options - Optional gateway, clock, deadline, and retry backoff overrides.
 * @returns The resolution outcome written back to `external_resource`.
 */
export async function resolveCredentialedResourceRow(
  row: CredentialedResourceRow,
  options: CredentialedUnfurlOptions = {},
): Promise<CredentialedUnfurlOutcome> {
  const now = options.now ?? new Date();
  const connectorProvider =
    row.provider === 'web' ? undefined : connectorProviderForResource(row.provider);
  if (row.createdBy === null || row.externalId === null || connectorProvider === undefined) {
    await markUnresolved(row.id, 'requires_connection', now);
    return 'requires_connection';
  }

  // Query integration rows before asking the gateway: in local/test mode the token resolver returns
  // a mock token even when no integration row exists for this actor.
  const connection = await findDisclosingActorConnection(
    row.organizationId,
    row.createdBy,
    connectorProvider,
  );
  if (connection === undefined) {
    await markUnresolved(row.id, 'requires_connection', now);
    return 'requires_connection';
  }

  const gateway = options.gateway ?? createConnectorGateway();
  const access = await gateway.openResourceSearch(row.createdBy, connectorProvider);
  if (!access.ok) {
    await markUnresolved(row.id, 'requires_connection', now);
    return 'requires_connection';
  }

  try {
    const resource = await withDeadline(
      access.search.resolveResource({ externalId: row.externalId }),
      options.deadlineMs,
    );
    if (resource === undefined) {
      await markUnresolved(row.id, 'forbidden', now);
      return 'forbidden';
    }
    await saveResolvedMetadata(row.id, connection.id, resource, now);
    return 'ok';
  } catch (err) {
    return recordCredentialedFailure(row, err, now, options.backoffMs);
  }
}

/** Check whether `row` can be re-authorized under a connected actor right now. */
function canAttemptEagerUnfurl(row: CredentialedResourceRow): boolean {
  return row.unfurlStatus === undefined || row.unfurlStatus === 'pending' || isRetryableStatus(row);
}

/**
 * Re-authorize an unresolved credentialed row when a connected actor discloses it, and eagerly
 * resolve its metadata under a tight deadline.
 *
 * @remarks
 * Leaves freshly created rows in `pending` when the disclosing actor has no active integration so
 * unconfigured workspaces incur zero unnecessary updates or provider calls.
 *
 * @param row - Newly inserted or existing `external_resource` row.
 * @param actorId - The disclosing actor saving the reference, or null when unknown.
 * @param options - Optional gateway, clock, and deadline overrides.
 * @returns True when `external_resource` changed status or metadata and search should re-index.
 */
export async function resolveIfActorConnected(
  row: CredentialedResourceRow,
  actorId: string | null,
  options: CredentialedUnfurlOptions = {},
): Promise<boolean> {
  const connectorProvider = eligibleConnectorForEager(row, actorId);
  if (actorId === null || connectorProvider === undefined || !canAttemptEagerUnfurl(row)) {
    return false;
  }
  const connection = await findDisclosingActorConnection(
    row.organizationId,
    actorId,
    connectorProvider,
  );
  if (connection === undefined) return false;

  const now = options.now ?? new Date();
  if (isRetryableStatus(row) || row.createdBy !== actorId) {
    const schema = await import('@docket/db');
    await schema.db
      .update(schema.externalResource)
      .set({ createdBy: actorId, unfurlStatus: 'pending', unfurlAfter: now, unfurlError: null })
      .where(eq(schema.externalResource.id, row.id));
  }

  try {
    const outcome = await resolveCredentialedResourceRow(
      { ...row, createdBy: actorId, unfurlAttempts: Math.max(1, row.unfurlAttempts) },
      { ...options, now, deadlineMs: options.deadlineMs ?? EAGER_UNFURL_DEADLINE_MS },
    );
    return outcome !== 'failed';
  } catch {
    // Eager resolution is best-effort; transient errors leave the row pending for the sweep.
    return false;
  }
}
