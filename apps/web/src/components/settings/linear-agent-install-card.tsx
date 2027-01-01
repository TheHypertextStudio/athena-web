'use client';

/**
 * `settings` — the admin-only "Install Athena as a Linear Agent" card.
 *
 * @remarks
 * Installing the Linear Agent platform app is a single, workspace-level admin grant
 * (`actor=app`) that lets `@athena` be mentioned and delegated to directly inside Linear — a
 * categorically different relationship from the `provider: 'linear'` data-sync connector the
 * generic Connections directory manages (see `integrations-linear-agent.ts`). It is intentionally
 * NOT one more row in {@link ProviderCategorySection}'s generic provider list: it gets its own
 * small, distinctly-labelled section so it never reads as "connect your personal Linear account."
 *
 * Renders nothing for a non-manager viewer rather than a disabled affordance — the decision to
 * grant Athena a workspace-wide app install is an administrative trust call a regular member has
 * no action to take on, so there is nothing for them to see (mirrors
 * {@link RecoveryNudgeBanner}'s "renders nothing when not applicable" shape, which is the one other
 * settings-adjacent surface in this codebase that fully hides rather than disables).
 *
 * The `provider: 'linear_agent'` integration row appears in the same
 * `GET /v1/orgs/:orgId/integrations` list every other integration does, so this reuses that cached
 * read (`queryKeys.integrations`) rather than adding a second fetch. Installing calls
 * `GET /v1/orgs/:orgId/integrations/linear-agent/install` for a signed authorize URL and navigates
 * the browser there; Linear's callback lands back on this page with `?linear_agent=connected` or
 * `?linear_agent=error` (see `integrations-linear-agent-oauth.ts`'s `settingsRedirect`).
 */
import type { IntegrationOut } from '@docket/connections/integration-contract';
import { MessageSquare } from '@docket/ui/icons';
import { Badge, Button, DecorativeIcon } from '@docket/ui/primitives';
import { FailureNotice } from '@/components/feedback';
import { failureSentence } from '@/lib/failure-presentation';
import { useAppSearchParams } from '@/lib/app-location';
import type { JSX } from 'react';

import { api } from '@/lib/api';
import { fetchAllIntegrations } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';

import { CardNote } from './card-note';
import { SettingRow } from './setting-row';
import { SettingsGroup } from './settings-group';
import { SETTINGS_NODES } from './settings-capabilities';

/** Props for {@link LinearAgentInstallCard}. */
export interface LinearAgentInstallCardProps {
  /** The active organization id. */
  orgId: string;
  /** Whether the caller may install/manage the Linear Agent (org `manage` capability). */
  canManage: boolean;
}

function linearAgentActionLabel(
  isPending: boolean,
  needsReauth: boolean,
  isErrored: boolean,
): string {
  if (isPending) return 'Connecting…';
  if (needsReauth) return 'Reconnect';
  if (isErrored) return 'Try again';
  return 'Install';
}

function LinearAgentFooter({
  installReturn,
  needsReauth,
  isErrored,
  queryError,
}: {
  readonly installReturn: string | null;
  readonly needsReauth: boolean;
  readonly isErrored: boolean;
  readonly queryError: unknown;
}): JSX.Element {
  return (
    <>
      {installReturn === 'connected' ? (
        <CardNote tone="muted">Athena was installed as a Linear agent.</CardNote>
      ) : null}
      {needsReauth ? (
        <CardNote tone="error">
          The Linear Agent connection expired. Reconnect the agent to keep delegating to Athena in
          Linear.
        </CardNote>
      ) : null}
      {isErrored || installReturn === 'error' ? (
        <FailureNotice
          title="Athena was not installed in Linear."
          detail="Try again, or check that the Linear Agent app is set up for this workspace."
        />
      ) : null}
      {queryError ? (
        <FailureNotice title={failureSentence(queryError, 'Linear Agent status did not load.')} />
      ) : null}
    </>
  );
}

/**
 * The admin-only "Install Athena as a Linear Agent" card.
 *
 * @param props - The {@link LinearAgentInstallCardProps}.
 * @returns the card, or `null` for a viewer who cannot manage the org.
 */
export function LinearAgentInstallCard({
  orgId,
  canManage,
}: LinearAgentInstallCardProps): JSX.Element | null {
  const searchParams = useAppSearchParams();
  const installReturn = searchParams.get('linear_agent');

  const integrationsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.integrations(orgId),
      () => fetchAllIntegrations(api, orgId),
      'Could not load the Linear Agent install status.',
    ),
  );

  const install = useApiMutation({
    mutationFn: () =>
      unwrap(
        () => api.v1.orgs[':orgId'].integrations['linear-agent'].install.$get({ param: { orgId } }),
        'Could not start the Linear Agent install.',
      ),
    onSuccess: (result) => {
      window.location.assign(result.url);
    },
  });

  // Admins/owners only — a regular member has no action to take on a workspace-level app grant,
  // so the section is absent entirely rather than shown read-only or disabled.
  if (!canManage) return null;

  const items: readonly IntegrationOut[] = integrationsQ.data?.items ?? [];
  const existing = items.find((item) => item.provider === 'linear_agent');
  const status = existing?.status;
  const isConnected = status === 'connected';
  const isPending = install.isPending;
  const needsReauth = !isPending && status === 'error' && existing?.lastErrorKind === 'auth';
  const isErrored = !isPending && status === 'error' && !needsReauth;
  const workspaceName = existing?.connection.externalWorkspaceName;

  const footer = (
    <LinearAgentFooter
      installReturn={installReturn}
      needsReauth={needsReauth}
      isErrored={isErrored}
      queryError={integrationsQ.isError ? integrationsQ.error : null}
    />
  );

  return (
    <SettingsGroup capability={SETTINGS_NODES.connectionsAgents} body="rows" footer={footer}>
      <SettingRow
        leading={<DecorativeIcon icon={MessageSquare} />}
        label="Athena as a Linear Agent"
        description={
          <>
            Let teammates @-mention and delegate to Athena directly inside Linear.
            {isConnected ? (
              <span className="block">
                {workspaceName ? `Installed to ${workspaceName}` : 'Installed'}
              </span>
            ) : null}
          </>
        }
        trailing={
          integrationsQ.isPending ? (
            <span className="text-on-surface-variant text-body-medium">Checking…</span>
          ) : isConnected ? (
            <Badge variant="secondary">Installed</Badge>
          ) : (
            <Button
              controlSize="md"
              variant="secondary"
              disabled={isPending}
              onClick={() => {
                install.mutate(undefined);
              }}
            >
              {linearAgentActionLabel(isPending, needsReauth, isErrored)}
            </Button>
          )
        }
      />
    </SettingsGroup>
  );
}
