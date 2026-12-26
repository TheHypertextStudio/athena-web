import type { IdentityOut } from '@docket/identity-access/identity-contract';
import type {
  IntegrationDirectoryProvider,
  IntegrationOut,
} from '@docket/connections/integration-contract';
import { describe, expect, it } from 'vitest';

import {
  availableLinearAccounts,
  groupDirectoryByCategory,
  groupMigratableDirectoryByCategory,
  isLiveSyncConnector,
  partitionConnectionsByPattern,
  visibleProviderConnections,
} from '../../../src/components/settings/integrations-selectors';

/** Minimal connection fixture for the pure settings selectors. */
function connection(
  id: string,
  provider: string,
  externalAccountId: string | null,
  status: IntegrationOut['status'] = 'connected',
): IntegrationOut {
  return { id, provider, externalAccountId, status } as IntegrationOut;
}

/** Minimal linked-identity fixture for the pure settings selectors. */
function identity(accountId: string, provider: IdentityOut['provider']): IdentityOut {
  return { accountId, provider } as IdentityOut;
}

/** Minimal directory-provider fixture for the grouping selector. */
function directoryProvider(
  provider: string,
  pattern: IntegrationDirectoryProvider['pattern'],
  category: string,
  migratable = false,
): IntegrationDirectoryProvider {
  return { provider, pattern, category, migratable } as IntegrationDirectoryProvider;
}

describe('multi-account integration settings selectors', () => {
  it('keeps every Linear connection visible instead of collapsing to the first row', () => {
    const rows = [
      connection('int-one', 'linear', 'lin-one'),
      connection('int-two', 'linear', 'lin-two'),
    ];

    expect(visibleProviderConnections('linear', rows)).toEqual(rows);
    expect(visibleProviderConnections('github', [])).toEqual([undefined]);
  });

  it('offers each unbound Linear identity while excluding accounts already connected', () => {
    const identities = [
      identity('lin-one', 'linear'),
      identity('lin-two', 'linear'),
      identity('gh-one', 'github'),
    ];
    const connections = [connection('int-one', 'linear', 'lin-one')];

    expect(availableLinearAccounts(identities, connections)).toEqual([identities[1]]);
  });

  it('keeps unfinished redirect attempts visible so a person can finish or repair them', () => {
    const pendingLinear = connection('int-pending', 'linear', 'lin-one', 'pending');
    const connectedLinear = connection('int-connected', 'linear', 'lin-two');
    const pendingGithub = connection('int-github-pending', 'github', null, 'pending');

    expect(visibleProviderConnections('linear', [pendingLinear, connectedLinear])).toEqual([
      pendingLinear,
      connectedLinear,
    ]);
    expect(visibleProviderConnections('github', [pendingGithub])).toEqual([pendingGithub]);
  });

  it('reserves a linked Linear identity while its connection is unfinished', () => {
    const identities = [identity('lin-one', 'linear')];
    const pending = [connection('int-pending', 'linear', 'lin-one', 'pending')];

    expect(availableLinearAccounts(identities, pending)).toEqual([]);
  });
});

describe('groupDirectoryByCategory', () => {
  const directory = [
    directoryProvider('gmail', 'connector', 'communication'),
    directoryProvider('calendar', 'connector', 'communication'),
    directoryProvider('linear', 'connector', 'project-management'),
    directoryProvider('asana', 'migration', 'project-management'),
    directoryProvider('hidden', 'connector', 'engineering'),
  ];
  const visibleAll = () => true;

  it('keeps only the requested pattern and groups by category in first-seen order', () => {
    const result = groupDirectoryByCategory(directory, 'connector', visibleAll);

    expect(result.map((g) => g.category)).toEqual([
      'communication',
      'project-management',
      'engineering',
    ]);
    expect(result[0]?.providers.map((p) => p.provider)).toEqual(['gmail', 'calendar']);
    // The migration-pattern 'asana' is excluded from a connector grouping.
    expect(result[1]?.providers.map((p) => p.provider)).toEqual(['linear']);
  });

  it('selects the migration pattern independently of the connector one', () => {
    const result = groupDirectoryByCategory(directory, 'migration', visibleAll);

    expect(result).toHaveLength(1);
    expect(result[0]?.category).toBe('project-management');
    expect(result[0]?.providers.map((p) => p.provider)).toEqual(['asana']);
  });

  it('drops providers the caller marks not visible, and empties a category left with none', () => {
    const result = groupDirectoryByCategory(
      directory,
      'connector',
      (provider) => provider !== 'hidden',
    );

    // 'engineering' held only the hidden provider, so it never becomes a group.
    expect(result.map((g) => g.category)).toEqual(['communication', 'project-management']);
  });
});

describe('migratable import selectors', () => {
  it('groups only migratable directory providers regardless of default pattern', () => {
    const directory = [
      directoryProvider('gmail', 'connector', 'communication', false),
      directoryProvider('linear', 'connector', 'project-management', true),
      directoryProvider('gtasks', 'connector', 'project-management', true),
      directoryProvider('notion', 'connector', 'project-management', false),
    ];

    const result = groupMigratableDirectoryByCategory(directory, () => true);

    expect(result).toHaveLength(1);
    expect(result[0]?.category).toBe('project-management');
    expect(result[0]?.providers.map((p) => p.provider)).toEqual(['linear', 'gtasks']);
  });

  it('partitions existing rows by pattern and detects live-sync mirror collisions', () => {
    const migration = {
      ...connection('int-mig', 'linear', 'lin-1'),
      pattern: 'migration',
      syncMode: 'import',
    } as IntegrationOut;
    const mirror = {
      ...connection('int-conn', 'linear', 'lin-2'),
      pattern: 'connector',
      syncMode: 'mirror',
    } as IntegrationOut;
    const importConnector = {
      ...connection('int-imp-conn', 'gtasks', 'gt-1'),
      pattern: 'connector',
      syncMode: 'import',
    } as IntegrationOut;

    expect(partitionConnectionsByPattern([mirror, migration, importConnector])).toEqual({
      migrations: [migration],
      connectors: [mirror, importConnector],
    });
    expect(isLiveSyncConnector(mirror)).toBe(true);
    expect(isLiveSyncConnector(migration)).toBe(false);
    expect(isLiveSyncConnector(importConnector)).toBe(false);
    expect(isLiveSyncConnector(undefined)).toBe(false);
  });
});
