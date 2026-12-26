/**
 * `settings` — pure derivations over the integrations/identities data.
 *
 * @remarks
 * These are the data layer's selectors: total functions from server data to the shapes the
 * Connections surface renders, with no React, no fetching, and no side effects. Keeping them here
 * (rather than inline in a component or hook) makes each independently testable and lets the
 * controller hook read as orchestration rather than arithmetic.
 */
import type { IdentityOut } from '@docket/identity-access/identity-contract';
import type {
  IntegrationDirectoryProvider,
  IntegrationOut,
  IntegrationPattern,
} from '@docket/connections/integration-contract';

function groupProvidersByCategory(
  providers: readonly IntegrationDirectoryProvider[],
): readonly { category: string; providers: readonly IntegrationDirectoryProvider[] }[] {
  const order: string[] = [];
  const map = new Map<string, IntegrationDirectoryProvider[]>();
  for (const provider of providers) {
    const list = map.get(provider.category);
    if (list) list.push(provider);
    else {
      order.push(provider.category);
      map.set(provider.category, [provider]);
    }
  }
  return order.map((category) => ({ category, providers: map.get(category) ?? [] }));
}

/**
 * Group the directory's providers of one connect pattern by category, in first-seen order,
 * keeping only those a feature should show (`isVisible`).
 */
export function groupDirectoryByCategory(
  directory: readonly IntegrationDirectoryProvider[],
  pattern: IntegrationPattern,
  isVisible: (provider: string) => boolean,
): readonly { category: string; providers: readonly IntegrationDirectoryProvider[] }[] {
  return groupProvidersByCategory(
    directory.filter((provider) => provider.pattern === pattern && isVisible(provider.provider)),
  );
}

/**
 * Group providers eligible for one-time import (`migratable === true`) by category, in first-seen
 * order, keeping only those the workspace can see (`isVisible`).
 */
export function groupMigratableDirectoryByCategory(
  directory: readonly IntegrationDirectoryProvider[],
  isVisible: (provider: string) => boolean,
): readonly { category: string; providers: readonly IntegrationDirectoryProvider[] }[] {
  return groupProvidersByCategory(
    directory.filter((provider) => provider.migratable && isVisible(provider.provider)),
  );
}

/** Existing integration rows split between one-time migrations and ongoing connectors. */
export interface PartitionedConnections {
  readonly migrations: readonly IntegrationOut[];
  readonly connectors: readonly IntegrationOut[];
}

/** Partition a provider's existing integration rows into `migration` and `connector` groups. */
export function partitionConnectionsByPattern(
  connections: readonly IntegrationOut[],
): PartitionedConnections {
  const migrations: IntegrationOut[] = [];
  const connectors: IntegrationOut[] = [];
  for (const connection of connections) {
    if (connection.pattern === 'migration') migrations.push(connection);
    else if (connection.pattern === 'connector') connectors.push(connection);
  }
  return { migrations, connectors };
}

/** Whether an existing integration is actively configured for live mirror sync. */
export function isLiveSyncConnector(existing: IntegrationOut | undefined): boolean {
  return existing?.pattern === 'connector' && existing.syncMode === 'mirror';
}

/**
 * Choose the connection rows a provider renders.
 *
 * @remarks
 * Linear is intentionally multi-account and returns every row. Legacy single-card providers keep
 * their first row (or one empty slot for the connect affordance), preserving their existing UI.
 * Pending rows stay visible because they carry the stable integration id that a repair must reuse.
 */
export function visibleProviderConnections(
  provider: string,
  connections: readonly IntegrationOut[],
): readonly (IntegrationOut | undefined)[] {
  return provider === 'linear' ? connections : [connections[0]];
}

/** Return linked Linear identities not already bound to a visible org connection. */
export function availableLinearAccounts(
  identities: readonly IdentityOut[],
  connections: readonly IntegrationOut[],
): readonly IdentityOut[] {
  const bound = new Set(
    connections
      .map((connection) => connection.externalAccountId)
      .filter((id): id is string => Boolean(id)),
  );
  return identities.filter(
    (identity) => identity.provider === 'linear' && !bound.has(identity.accountId),
  );
}
