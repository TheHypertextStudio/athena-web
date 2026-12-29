'use client';

/**
 * `settings` — Org Settings → Connections → Slack.
 *
 * @remarks
 * Owns workspace-level Slack bot status, Focus privacy ceiling, default capture emoji (any
 * standard or custom emoji), and public unfurl and Canvas refresh toggles, and composes
 * {@link SlackChannelBindingsSection} for channel-to-work-object bindings. Personal `xoxp-`
 * presence toggles live separately in {@link SlackPersonalSettingsSection}.
 */
import { MessageSquare } from '@docket/ui/icons';
import {
  Badge,
  Button,
  DecorativeIcon,
  Input,
  Select,
  Skeleton,
  Switch,
} from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useId, useState } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { useApiMutation, useApiQuery } from '@/lib/query';

import { CardNote } from './card-note';
import { SettingRow } from './setting-row';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';
import { SlackChannelBindingsSection } from './slack-channel-bindings-section';
import {
  COMMON_CAPTURE_EMOJIS,
  formatEmojiLabel,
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

interface OrgEmojiEditorProps {
  readonly value: string;
  readonly disabled: boolean;
  readonly onSave: (emoji: string) => void;
}

function OrgEmojiEditor({ value, disabled, onSave }: OrgEmojiEditorProps): JSX.Element {
  const inputId = useId();
  const listId = useId();
  const [draft, setDraft] = useState(value);
  const trimmed = draft.trim();
  const dirty = trimmed.length > 0 && trimmed !== value;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={inputId} className="sr-only">
        Default capture emoji
      </label>
      <Input
        id={inputId}
        list={listId}
        value={draft}
        disabled={disabled}
        placeholder="pushpin"
        className="w-40 font-mono"
        onChange={(event) => {
          setDraft(event.target.value);
        }}
      />
      <datalist id={listId}>
        {COMMON_CAPTURE_EMOJIS.map((emoji) => (
          <option key={emoji} value={emoji} />
        ))}
      </datalist>
      <Button
        type="button"
        variant="secondary"
        controlSize="sm"
        disabled={disabled || !dirty}
        onClick={() => {
          if (trimmed.length > 0) onSave(trimmed);
        }}
      >
        Save
      </Button>
    </div>
  );
}

interface OrgControlsBodyProps {
  readonly view: SlackOrgSettingsView;
  readonly disabled: boolean;
  readonly onPatch: (patch: SlackOrgSettingsPatch) => void;
}

function OrgFeatureSwitches({ view, disabled, onPatch }: OrgControlsBodyProps): JSX.Element {
  return (
    <>
      <SettingRow
        label="Public link previews"
        description="Show Docket metadata when a linked workspace record is posted in a matching channel."
        trailing={
          <Switch
            aria-label="Public link previews"
            checked={view.settings.publicUnfurlEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onPatch({ publicUnfurlEnabled: checked });
            }}
          />
        }
      />
      <SettingRow
        label="Channel Canvas updates"
        description="Keep bound channel Canvases updated when health, milestones, or blockers change."
        trailing={
          <Switch
            aria-label="Channel Canvas updates"
            checked={view.settings.canvasRefreshEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onPatch({ canvasRefreshEnabled: checked });
            }}
          />
        }
      />
    </>
  );
}

function OrgControlsBody({ view, disabled, onPatch }: OrgControlsBodyProps): JSX.Element {
  const ceilingId = useId();
  return (
    <>
      <SettingRow
        label={
          <label htmlFor={ceilingId} className="text-label-large text-on-surface">
            Focus privacy ceiling
          </label>
        }
        description="Highest detail members may show in this Slack workspace. Org work defaults to this level."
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
        label="Default capture emoji"
        description={`Any standard or custom Slack emoji starts Quick Capture. Current: ${formatEmojiLabel(view.settings.defaultCaptureEmoji)}.`}
        trailingLayout="stacked-on-narrow"
        trailing={
          <OrgEmojiEditor
            key={view.settings.defaultCaptureEmoji}
            value={view.settings.defaultCaptureEmoji}
            disabled={disabled}
            onSave={(emoji) => {
              onPatch({ defaultCaptureEmoji: emoji });
            }}
          />
        }
      />
      <OrgFeatureSwitches view={view} disabled={disabled} onPatch={onPatch} />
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
          ? 'Connect your Slack workspace to enable Anchor Cards, link previews, and capture defaults.'
          : 'An org admin must connect Slack before workspace settings can be edited.'}
      </CardNote>
    );
  }
  if (!canManage) {
    return <CardNote tone="muted">Only org admins can change workspace Slack settings.</CardNote>;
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
      description="Workspace bot connection for Anchor Cards, link previews, and capture defaults."
      body="rows"
    >
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-3/4" />
      </div>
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
  const description = view.workspaceName
    ? `Workspace bot for ${view.workspaceName}.`
    : 'Workspace bot for Anchor Cards, link previews, and capture defaults.';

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
        <OrgControlsBody
          view={view}
          disabled={!canManage || view.status === 'disconnected' || update.isPending}
          onPatch={(patch) => {
            update.mutate(patch);
          }}
        />
      </SettingsGroup>
      <SlackChannelBindingsSection orgId={orgId} canManage={canManage} />
    </div>
  );
}
