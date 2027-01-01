'use client';

/**
 * `settings` — the **Import** feature: move everything from another tool into Docket, *once* (Docket
 * becomes the source of truth and the tool can be retired).
 *
 * @remarks
 * A different product from Connections, kept separate on purpose. Import lists providers marked
 * `migratable` in the directory and creates `migration` integrations (`syncMode: 'import'`,
 * `writeBack: false`). When an account already runs live mirror sync in Connections, Import
 * surfaces its live-sync status with a link to Connections and requires explicit confirmation
 * before converting that integration to a one-time import.
 */
import type {
  IntegrationDirectoryProvider,
  IntegrationOut,
} from '@docket/connections/integration-contract';
import type { TeamOut } from '../../lib/contracts/team';
import { useMemo, useState } from 'react';

import {
  groupMigratableDirectoryByCategory,
  isLiveSyncConnector,
  partitionConnectionsByPattern,
  visibleProviderConnections,
} from './integrations-selectors';
import { categoryLabel } from './integrations-config';
import type { LinearAddModel } from './linear-add-account-row';
import type { ProviderRowModel } from './provider-category-section';
import {
  useIntegrationsData,
  type ConfirmDisconnectModel,
  type ConnectPattern,
  type ProviderRowActions,
  type ProviderRowState,
} from './use-integrations-data';

/** Import always creates a one-time migration with write-back disabled. */
const MIGRATION_PATTERN: ConnectPattern = {
  pattern: 'migration',
  syncMode: 'import',
  writeBack: false,
};

/** Target row awaiting user confirmation to convert from live sync to one-time import. */
export interface ConvertToImportTarget {
  readonly provider: IntegrationDirectoryProvider;
  readonly existing: IntegrationOut;
  readonly accountLabel: string | null;
}

/** Confirmation dialog model for converting a live-sync connector into a one-time import. */
export interface ConfirmConvertModel {
  readonly target: ConvertToImportTarget | null;
  readonly pending: boolean;
  readonly request: (provider: IntegrationDirectoryProvider, existing: IntegrationOut) => void;
  readonly confirm: () => void;
  readonly cancel: () => void;
}

/** An import row annotated with whether a live-sync integration already covers it. */
export interface ImportProviderRowModel extends ProviderRowModel {
  readonly liveSyncCollision: boolean;
}

/** One import category section: a label, its rows, and an optional Linear account picker. */
export interface ImportCategoryModel {
  readonly category: string;
  readonly label: string;
  readonly rows: readonly ImportProviderRowModel[];
  readonly linearAdd: LinearAddModel | null;
}

/** Cross-link copy directing from Import back to Connections. */
export interface ImportIntroLink {
  readonly crossHref: string;
  readonly crossText: string;
}

/** The complete Import view model. */
export interface ImportController {
  readonly orgId: string;
  readonly canManage: boolean;
  readonly teams: readonly TeamOut[];
  readonly loading: boolean;
  readonly loadError: unknown;
  readonly productRequired: boolean;
  readonly intro: ImportIntroLink;
  readonly connectionsHref: string;
  readonly categories: readonly ImportCategoryModel[];
  readonly confirm: ConfirmDisconnectModel;
  readonly convertConfirm: ConfirmConvertModel;
  readonly onRequestConvert: (
    provider: IntegrationDirectoryProvider,
    existing: IntegrationOut,
  ) => void;
}

/** Inputs for {@link useImportController}. */
export interface UseImportControllerArgs {
  readonly orgId: string;
  readonly canManage: boolean;
}

function accountLabelOf(existing: IntegrationOut): string | null {
  return (
    existing.connection.account ??
    existing.connection.externalWorkspaceName ??
    existing.externalAccountId ??
    null
  );
}

interface BuildImportRowsArgs {
  readonly provider: IntegrationDirectoryProvider;
  readonly connections: readonly IntegrationOut[];
  readonly rowState: (provider: string, existing: IntegrationOut | undefined) => ProviderRowState;
  readonly rowActions: (
    provider: IntegrationDirectoryProvider,
    existing: IntegrationOut | undefined,
    connect: ConnectPattern,
  ) => ProviderRowActions;
}

function buildImportRowsForProvider({
  provider,
  connections,
  rowState,
  rowActions,
}: BuildImportRowsArgs): readonly (ProviderRowModel & { readonly liveSyncCollision: boolean })[] {
  const { migrations, connectors } = partitionConnectionsByPattern(connections);
  const ordered = [...migrations, ...connectors];
  return visibleProviderConnections(provider.provider, ordered).map((existing) => ({
    key: existing?.id ?? provider.provider,
    provider,
    existing,
    actionLabel: 'Import',
    connectHint: 'One-time full import',
    configurable: false,
    state: rowState(provider.provider, existing),
    actions: rowActions(provider, existing, MIGRATION_PATTERN),
    liveSyncCollision: isLiveSyncConnector(existing),
  }));
}

import type { ConnectorProviderId } from '@docket/connections/provider-catalog-contract';
import type { IdentityOut } from '@docket/identity-access/identity-contract';
import type { IntegrationRole } from '@docket/connections/integration-contract';

interface UseImportLinearAddArgs {
  readonly canManage: boolean;
  readonly orgId: string;
  readonly directory: readonly IntegrationDirectoryProvider[];
  readonly byProvider: ReadonlyMap<string, IntegrationOut[]>;
  readonly availableLinearIdentities: readonly IdentityOut[];
  readonly isBusy: (provider: string) => boolean;
  readonly connectAccount: (
    provider: ConnectorProviderId,
    roles: readonly IntegrationRole[],
    externalAccountId: string | undefined,
    connect: ConnectPattern,
  ) => Promise<void>;
}

function useImportLinearAdd({
  canManage,
  orgId,
  directory,
  byProvider,
  availableLinearIdentities,
  isBusy,
  connectAccount,
}: UseImportLinearAddArgs): LinearAddModel | null {
  const [selectedLinearAccountId, setSelectedLinearAccountId] = useState('');
  return useMemo<LinearAddModel | null>(() => {
    if (!canManage) return null;
    const linearRoles = directory.find((p) => p.provider === 'linear')?.roles ?? [];
    const connectedCount = byProvider.get('linear')?.length ?? 0;
    return {
      available: availableLinearIdentities,
      selectedId: selectedLinearAccountId,
      setSelectedId: setSelectedLinearAccountId,
      busy: isBusy('linear'),
      connect: () => {
        if (!selectedLinearAccountId) return;
        void connectAccount('linear', linearRoles, selectedLinearAccountId, MIGRATION_PATTERN).then(
          () => {
            setSelectedLinearAccountId('');
          },
        );
      },
      addAccountsHref: `/orgs/${orgId}/settings/connected-accounts`,
      connectedCount,
      title: connectedCount === 0 ? 'Import from Linear' : 'Import another Linear account',
      description: 'One-time full import',
      actionLabel: 'Import',
      busyLabel: 'Importing…',
      linkLabel:
        connectedCount === 0 ? 'Link a Linear account first' : 'Link another Linear account first',
    };
  }, [
    canManage,
    directory,
    byProvider,
    availableLinearIdentities,
    selectedLinearAccountId,
    isBusy,
    connectAccount,
    orgId,
  ]);
}

function useConvertConfirm(
  isBusy: (provider: string) => boolean,
  connectAccount: UseImportLinearAddArgs['connectAccount'],
): ConfirmConvertModel {
  const [convertTarget, setConvertTarget] = useState<ConvertToImportTarget | null>(null);
  const request = (provider: IntegrationDirectoryProvider, existing: IntegrationOut): void => {
    setConvertTarget({ provider, existing, accountLabel: accountLabelOf(existing) });
  };
  return {
    target: convertTarget,
    pending: convertTarget ? isBusy(convertTarget.provider.provider) : false,
    request,
    confirm: () => {
      if (!convertTarget) return;
      const { provider, existing } = convertTarget;
      // Slack uses dual-grant workspace install rather than the Connector import pipeline.
      if (provider.provider === 'slack') {
        setConvertTarget(null);
        return;
      }
      void connectAccount(
        provider.provider,
        provider.roles,
        existing.externalAccountId ?? undefined,
        MIGRATION_PATTERN,
      ).finally(() => {
        setConvertTarget(null);
      });
    },
    cancel: () => {
      setConvertTarget(null);
    },
  };
}

/** The Import feature controller: assembles the one-time-migration view model over shared data. */
export function useImportController({
  orgId,
  canManage,
}: UseImportControllerArgs): ImportController {
  const data = useIntegrationsData(orgId);
  const { directory, byProvider, teams, isVisible, rowState, rowActions } = data;
  const grouped = useMemo(
    () => groupMigratableDirectoryByCategory(directory, isVisible),
    [directory, isVisible],
  );
  const linearAdd = useImportLinearAdd({
    canManage,
    orgId,
    directory,
    byProvider,
    availableLinearIdentities: data.availableLinearIdentities,
    isBusy: data.isBusy,
    connectAccount: data.connectAccount,
  });
  const categories = useMemo<readonly ImportCategoryModel[]>(
    () =>
      grouped.map(({ category, providers }) => ({
        category,
        label: categoryLabel(category),
        rows: providers.flatMap((provider) =>
          buildImportRowsForProvider({
            provider,
            connections: byProvider.get(provider.provider) ?? [],
            rowState,
            rowActions,
          }),
        ),
        linearAdd: providers.some((p) => p.provider === 'linear') ? linearAdd : null,
      })),
    [grouped, byProvider, rowState, rowActions, linearAdd],
  );
  const convertConfirm = useConvertConfirm(data.isBusy, data.connectAccount);

  return {
    orgId,
    canManage,
    teams,
    loading: data.loading,
    loadError: data.loadError,
    productRequired: data.productRequired,
    intro: {
      crossHref: `/orgs/${orgId}/settings/connections`,
      crossText: 'Want to keep a tool in sync instead? Connect the tool →',
    },
    connectionsHref: `/orgs/${orgId}/settings/connections`,
    categories,
    confirm: data.confirm,
    convertConfirm,
    onRequestConvert: convertConfirm.request,
  };
}
