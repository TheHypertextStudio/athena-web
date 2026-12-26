'use client';

/**
 * `settings` — the **Import** panel: move everything from another tool into Docket, once.
 *
 * @remarks
 * Composes migratable providers (`Linear`, `Google Tasks`) with one-time import framing, Linear's
 * linked-account selector, and a confirmation-gated collision guard when an account is already
 * configured for live mirror sync in Connections.
 */
import type { JSX } from 'react';

import { ConvertToImportDialog } from './convert-to-import-dialog';
import { DisconnectConfirmDialog } from './disconnect-confirm-dialog';
import { ImportCollisionCard } from './import-collision-card';
import { IntegrationsIntro } from './integrations-intro';
import { IntegrationsStatus } from './integrations-status';
import { ProductRequiredNotice } from './product-required-notice';
import { ProviderCategorySection, type ProviderRowModel } from './provider-category-section';
import { useImportController } from './use-import-controller';

/** Props for {@link ImportPanel}. */
export interface ImportPanelProps {
  orgId: string;
  canManage: boolean;
}

/** The Import settings panel (one-time migration). */
export function ImportPanel({ orgId, canManage }: ImportPanelProps): JSX.Element {
  const c = useImportController({ orgId, canManage });

  if (c.productRequired) {
    return (
      <ProductRequiredNotice
        orgId={c.orgId}
        title="Import external work with Docket Pro"
        body="Docket Pro adds one-time imports from supported tools. The rest of your workspace remains available on your current plan."
      />
    );
  }

  return (
    <IntegrationsStatus loading={c.loading} loadError={c.loadError}>
      <div className="flex flex-col gap-6">
        <IntegrationsIntro crossHref={c.intro.crossHref} crossText={c.intro.crossText} />

        {c.categories.map((section) => {
          const rows: ProviderRowModel[] = section.rows.map((row) =>
            row.liveSyncCollision && row.existing
              ? {
                  ...row,
                  customContent: (
                    <ImportCollisionCard
                      provider={row.provider}
                      existing={row.existing}
                      canManage={c.canManage}
                      busy={row.state.busy}
                      connectionsHref={c.connectionsHref}
                      actionError={row.state.actionError}
                      onRequestConvert={() => {
                        if (row.existing) c.onRequestConvert(row.provider, row.existing);
                      }}
                    />
                  ),
                }
              : row,
          );
          return (
            <ProviderCategorySection
              key={section.category}
              label={section.label}
              rows={rows}
              orgId={c.orgId}
              teams={c.teams}
              canManage={c.canManage}
              linearAdd={section.linearAdd ?? undefined}
            />
          );
        })}

        <DisconnectConfirmDialog
          providerName={c.confirm.target?.providerName ?? null}
          onConfirm={c.confirm.confirm}
          onCancel={c.confirm.cancel}
        />

        <ConvertToImportDialog
          providerName={c.convertConfirm.target?.provider.name ?? null}
          accountLabel={c.convertConfirm.target?.accountLabel}
          pending={c.convertConfirm.pending}
          onConfirm={c.convertConfirm.confirm}
          onCancel={c.convertConfirm.cancel}
        />
      </div>
    </IntegrationsStatus>
  );
}
