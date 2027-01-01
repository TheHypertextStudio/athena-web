'use client';

/**
 * `settings` — Org Settings → Connections → Slack.
 *
 * @remarks
 * Owns workspace-level Slack bot status, the Focus status limit, and the link preview switch, and
 * composes {@link SlackChannelBindingsSection} for channels. Personal `xoxp-`
 * presence toggles live separately in {@link SlackPersonalSettingsSection}.
 */
import { MessageSquare } from '@docket/ui/icons';
import { Badge, Button, DecorativeIcon, Select, Skeleton, Switch } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useId } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { useApiMutation, useApiQuery } from '@/lib/query';

import { CardNote } from './card-note';
import { SettingRow } from './setting-row';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';
import { SlackChannelBindingsSection } from './slack-channel-bindings-section';
import {
  patchSlackOrgSettings,
  SLACK_PRIVACY_OPTIONS,
  slackOrgSettingsQuery,
  slackQueryKeys,
  type SlackConnectionStatus,
  type SlackOrgSettingsPatch,
  type SlackOrgSettingsView,
  type SlackPrivacyLevel,
} from './slack-settings-client';

/** Props for {@link SlackOrgSettingsSection}. */
export interface SlackOrgSettingsSectionProps {
  /** Active organization id. */
  readonly orgId: string;
  /** Whether the viewer holds `manage` capability in the organization. */
  readonly canManage: boolean;
  /** Optional callback triggered by the Connect / Reconnect Slack button. */
  readonly onConnect?: () => void;
}

function statusBadgeVariant(
  status: SlackConnectionStatus,
): 'default' | 'secondary' | 'destructive' {
  if (status === 'connected') return 'default';
  if (status === 'error') return 'destructive';
  return 'secondary';
}

function statusLabel(status: SlackConnectionStatus): string {
  if (status === 'connected') return 'Connected';
  if (status === 'error') return 'Disconnected';
  return 'Not connected';
}

function connectLabel(status: SlackConnectionStatus): string {
  return status === 'disconnected' ? 'Connect Slack' : 'Reconnect Slack';
}

interface OrgControlsBodyProps {
  readonly view: SlackOrgSettingsView;
  readonly disabled: boolean;
  readonly onPatch: (patch: SlackOrgSettingsPatch) => void;
}

function OrgControlsBody({ view, disabled, onPatch }: OrgControlsBodyProps): JSX.Element {
  const ceilingId = useId();
  return (
    <>
      <SettingRow
        label={
          <label htmlFor={ceilingId} className="text-label-large text-on-surface">
            Most a status can show
          </label>
        }
        description="The limit for everyone’s Slack status while they focus."
        trailing={
          <Select
            id={ceilingId}
            value={view.settings.privacyCeiling}
            disabled={disabled}
            className="w-48"
            onChange={(event) => {
              onPatch({ privacyCeiling: event.target.value as SlackPrivacyLevel });
            }}
          >
            {SLACK_PRIVACY_OPTIONS.map((option) => (
              <option key={option.value} value={option.value}>
                {option.ceilingLabel}
              </option>
            ))}
          </Select>
        }
      />
      <SettingRow
        label="Link previews"
        description="Show a preview when someone pastes a Docket link."
        trailing={
          <Switch
            aria-label="Link previews"
            checked={view.settings.publicUnfurlEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onPatch({ publicUnfurlEnabled: checked });
            }}
          />
        }
      />
    </>
  );
}

interface OrgSettingsFooterProps {
  readonly view: SlackOrgSettingsView;
  readonly canManage: boolean;
}

function OrgSettingsFooter({ view, canManage }: OrgSettingsFooterProps): JSX.Element | null {
  if (view.status === 'error' && view.disconnectedMessage) {
    return (
      <CardNote tone="error" title="Slack disconnected">
        {view.disconnectedMessage}
      </CardNote>
    );
  }
  if (view.status === 'disconnected') {
    return (
      <CardNote tone="muted">
        {canManage
          ? 'Connect your Slack workspace to change these settings.'
          : 'An admin must connect Slack first.'}
      </CardNote>
    );
  }
  if (!canManage) {
    return <CardNote tone="muted">Only admins can change these settings.</CardNote>;
  }
  return null;
}

interface OrgSettingsActionProps {
  readonly status: SlackConnectionStatus;
  readonly canManage: boolean;
  readonly onConnect?: (() => void) | undefined;
}

function OrgSettingsAction({ status, canManage, onConnect }: OrgSettingsActionProps): JSX.Element {
  return (
    <div className="flex items-center gap-2">
      <Badge variant={statusBadgeVariant(status)}>{statusLabel(status)}</Badge>
      {canManage && onConnect ? (
        <Button
          type="button"
          variant={status === 'error' ? 'default' : 'secondary'}
          controlSize="sm"
          onClick={onConnect}
        >
          {connectLabel(status)}
        </Button>
      ) : null}
    </div>
  );
}

function OrgSettingsSkeleton(): JSX.Element {
  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectionsSlack}
      icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
      description="Save messages as tasks and preview Docket links in Slack."
      body="padded"
    >
      <Skeleton className="h-6 w-2/3" />
    </SettingsGroup>
  );
}

/** Org Settings → Connections → Slack panel. */
export function SlackOrgSettingsSection({
  orgId,
  canManage,
  onConnect,
}: SlackOrgSettingsSectionProps): JSX.Element {
  const qc = useQueryClient();
  const settingsQ = useApiQuery(slackOrgSettingsQuery(orgId));
  const update = useApiMutation({
    mutationFn: (patch: SlackOrgSettingsPatch) => patchSlackOrgSettings(orgId, patch),
    onSuccess: (next) => {
      qc.setQueryData(slackQueryKeys.orgSettings(orgId), next);
      void qc.invalidateQueries({ queryKey: slackQueryKeys.personalSettings() });
    },
  });

  if (settingsQ.isPending) return <OrgSettingsSkeleton />;
  if (settingsQ.isError) {
    return (
      <SettingsGroup
        capability={SETTINGS_NODES.connectionsSlack}
        icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
        body="padded"
      >
        <QueryLoadFailure size="panel" title="Slack settings" query={settingsQ} />
      </SettingsGroup>
    );
  }

  const view = settingsQ.data;
  const isConnected = view.status === 'connected';
  const description = view.workspaceName
    ? `Connected to ${view.workspaceName}.`
    : 'Save messages as tasks and preview Docket links in Slack.';

  return (
    <div className="flex flex-col gap-6">
      <SettingsGroup
        capability={SETTINGS_NODES.connectionsSlack}
        icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
        description={description}
        action={
          <OrgSettingsAction status={view.status} canManage={canManage} onConnect={onConnect} />
        }
        body="rows"
        footer={<OrgSettingsFooter view={view} canManage={canManage} />}
      >
        {isConnected ? (
          <OrgControlsBody
            view={view}
            disabled={!canManage || update.isPending}
            onPatch={(patch) => {
              update.mutate(patch);
            }}
          />
        ) : null}
      </SettingsGroup>
      {isConnected ? <SlackChannelBindingsSection orgId={orgId} canManage={canManage} /> : null}
    </div>
  );
}
