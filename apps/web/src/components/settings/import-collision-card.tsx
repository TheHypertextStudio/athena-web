'use client';

/**
 * `settings` — Import card for a provider account that currently runs live mirror sync.
 */
import type {
  IntegrationDirectoryProvider,
  IntegrationOut,
} from '@docket/connections/integration-contract';
import { Button, DecorativeIcon } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { FailureNotice } from '@/components/feedback';
import NextLink from '@/components/docket-link';

import { CardNote } from './card-note';
import { providerIcon } from './integrations-config';

/** Human label describing the existing live-sync connection's current status. */
function liveSyncStatusLabel(status: IntegrationOut['status']): string {
  switch (status) {
    case 'connected':
      return 'Live sync is active';
    case 'pending':
      return 'Live sync setup is unfinished';
    case 'error':
      return 'Live sync needs attention';
    case 'disconnected':
      return 'Live sync is disconnected';
  }
}

/** Display label identifying which external account owns a connection row. */
function connectionAccountLabel(existing: IntegrationOut): string | null {
  return (
    existing.connection.account ??
    existing.connection.externalWorkspaceName ??
    existing.externalAccountId ??
    null
  );
}

/** Props for {@link ImportCollisionCard}. */
export interface ImportCollisionCardProps {
  /** Directory metadata for the provider. */
  readonly provider: IntegrationDirectoryProvider;
  /** The existing live-sync connector row colliding with this import target. */
  readonly existing: IntegrationOut;
  /** Whether the current viewer may manage workspace integrations. */
  readonly canManage: boolean;
  /** Whether a conversion request is in flight for this provider. */
  readonly busy: boolean;
  /** Link to the workspace Connections page where live sync is managed. */
  readonly connectionsHref: string;
  /** Application-owned error copy from a failed conversion attempt. */
  readonly actionError: string | null;
  /** Request explicit confirmation before converting to a one-time import. */
  readonly onRequestConvert: () => void;
}

/**
 * Renders a colliding live-sync connection inside `Settings -> Import` with its status, a link to
 * `Settings -> Connections`, and a confirmation-gated convert action.
 */
export function ImportCollisionCard({
  provider,
  existing,
  canManage,
  busy,
  connectionsHref,
  actionError,
  onRequestConvert,
}: ImportCollisionCardProps): JSX.Element {
  const ProviderIcon = providerIcon(provider.provider);
  const accountLabel = connectionAccountLabel(existing);
  const statusText = liveSyncStatusLabel(existing.status);

  return (
    <li className="bg-surface-container-low overflow-hidden rounded-xl">
      <div className="grid grid-cols-[auto_minmax(0,1fr)] items-start gap-x-3 gap-y-2 p-4 sm:grid-cols-[auto_minmax(0,1fr)_auto] sm:items-center">
        <DecorativeIcon icon={ProviderIcon} className="bg-surface-container shrink-0" />
        <div className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="text-on-surface text-label-large">{provider.name}</span>
          <span className="text-on-surface-variant text-body-medium">
            {accountLabel ? `${accountLabel} · ${statusText}` : statusText}
          </span>
        </div>
        <div className="col-start-2 justify-self-end sm:col-start-3 sm:row-start-1">
          {canManage ? (
            <Button controlSize="md" variant="ghost" disabled={busy} onClick={onRequestConvert}>
              {busy ? 'Converting…' : 'Convert to import'}
            </Button>
          ) : (
            <span className="text-on-surface-variant text-body-medium">
              Ask an admin to configure
            </span>
          )}
        </div>
      </div>

      <CardNote tone="muted">
        {`${statusText} in Connections. `}
        <NextLink href={connectionsHref} className="text-primary hover:underline">
          Manage in Connections
        </NextLink>
      </CardNote>
      {actionError ? <FailureNotice title={actionError} /> : null}
    </li>
  );
}
