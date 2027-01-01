'use client';

/**
 * `settings` — Personal Settings → Connections → Slack.
 *
 * @remarks
 * Owns the caller's personal `xoxp-` Slack grant status, Focus status and DND snooze toggles,
 * what the status shows within the workspace limit, and the personal-work naming opt-in.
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
import {
  patchSlackPersonalSettings,
  postSlackPresencePause,
  SLACK_PRIVACY_OPTIONS,
  SLACK_PRIVACY_RANK,
  slackPersonalSettingsQuery,
  slackQueryKeys,
  type SlackPersonalSettingsPatch,
  type SlackPersonalSettingsView,
  type SlackPrivacyLevel,
} from './slack-settings-client';

/** Props for {@link SlackPersonalSettingsSection}. */
export interface SlackPersonalSettingsSectionProps {
  /** Optional callback triggered by the Link / Reconnect Slack button. */
  readonly onLinkAccount?: () => void;
}

const DEFAULT_OPTION_VALUE = '__org_default__';

interface PersonalPrivacyRowProps {
  readonly view: SlackPersonalSettingsView;
  readonly detailDisabled: boolean;
  readonly onPatch: (patch: SlackPersonalSettingsPatch) => void;
}

function PersonalPrivacyRow({
  view,
  detailDisabled,
  onPatch,
}: PersonalPrivacyRowProps): JSX.Element {
  const privacyId = useId();
  const ceilingRank = SLACK_PRIVACY_RANK[view.orgCeiling];
  const ceilingLabel =
    SLACK_PRIVACY_OPTIONS.find((option) => option.value === view.orgCeiling)?.ceilingLabel ??
    'Project name';

  return (
    <SettingRow
      label={
        <label htmlFor={privacyId} className="text-label-large text-on-surface">
          What your status shows
        </label>
      }
      description={`Your workspace allows up to: ${ceilingLabel.toLowerCase()}.`}
      trailing={
        <Select
          id={privacyId}
          value={view.settings.privacyLevel ?? DEFAULT_OPTION_VALUE}
          disabled={detailDisabled}
          className="w-52"
          onChange={(event) => {
            const raw = event.target.value;
            onPatch({
              privacyLevel: raw === DEFAULT_OPTION_VALUE ? null : (raw as SlackPrivacyLevel),
            });
          }}
        >
          <option value={DEFAULT_OPTION_VALUE}>Workspace default</option>
          {SLACK_PRIVACY_OPTIONS.map((option) => {
            const blocked = SLACK_PRIVACY_RANK[option.value] > ceilingRank;
            return (
              <option key={option.value} value={option.value} disabled={blocked}>
                {option.personalLabel}
                {blocked ? ' (not allowed)' : ''}
              </option>
            );
          })}
        </Select>
      }
    />
  );
}

interface PersonalFocusRowsProps {
  readonly view: SlackPersonalSettingsView;
  readonly disabled: boolean;
  readonly onPatch: (patch: SlackPersonalSettingsPatch) => void;
}

function PersonalFocusRows({ view, disabled, onPatch }: PersonalFocusRowsProps): JSX.Element {
  const detailDisabled = disabled || !view.settings.focusStatusEnabled;

  return (
    <>
      <SettingRow
        label="Show Focus in your status"
        description="While a timer runs in Docket, for up to 2 hours."
        trailing={
          <Switch
            aria-label="Show Focus in your status"
            checked={view.settings.focusStatusEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onPatch({ focusStatusEnabled: checked });
            }}
          />
        }
      />
      <SettingRow
        label="Pause notifications"
        description="Turn on Do Not Disturb while a timer runs."
        trailing={
          <Switch
            aria-label="Pause notifications"
            checked={view.settings.dndEnabled}
            disabled={detailDisabled}
            onCheckedChange={(checked) => {
              onPatch({ dndEnabled: checked });
            }}
          />
        }
      />
      <PersonalPrivacyRow view={view} detailDisabled={detailDisabled} onPatch={onPatch} />
      <SettingRow
        label="Show personal task names"
        description="Otherwise personal work shows as “Focusing”."
        trailing={
          <Switch
            aria-label="Show personal task names"
            checked={view.settings.allowPersonalTitles}
            disabled={detailDisabled}
            onCheckedChange={(checked) => {
              onPatch({ allowPersonalTitles: checked });
            }}
          />
        }
      />
    </>
  );
}

interface PersonalOtherRowsProps {
  readonly view: SlackPersonalSettingsView;
  readonly disabled: boolean;
  readonly onTogglePause: (paused: boolean) => void;
}

function PersonalOtherRows({ view, disabled, onTogglePause }: PersonalOtherRowsProps): JSX.Element {
  return (
    <>
      <SettingRow
        label="Pause status updates"
        description={
          view.settings.paused
            ? 'Docket isn’t updating your status.'
            : 'Clears your Focus status until you resume.'
        }
        trailing={
          <Button
            type="button"
            variant="secondary"
            controlSize="sm"
            disabled={disabled}
            onClick={() => {
              onTogglePause(!view.settings.paused);
            }}
          >
            {view.settings.paused ? 'Resume' : 'Pause'}
          </Button>
        }
      />
    </>
  );
}

interface PersonalBadgeDescriptor {
  readonly variant: 'default' | 'secondary' | 'destructive';
  readonly label: string;
}

function personalBadge(view: SlackPersonalSettingsView): PersonalBadgeDescriptor {
  if (view.status === 'error') return { variant: 'destructive', label: 'Disconnected' };
  if (!view.hasPersonalLink) return { variant: 'secondary', label: 'Not linked' };
  return { variant: 'default', label: view.settings.paused ? 'Paused' : 'Linked' };
}

interface PersonalActionProps {
  readonly view: SlackPersonalSettingsView;
  readonly onLinkAccount?: (() => void) | undefined;
}

function PersonalSettingsAction({ view, onLinkAccount }: PersonalActionProps): JSX.Element {
  const badge = personalBadge(view);
  return (
    <div className="flex items-center gap-2">
      <Badge variant={badge.variant}>{badge.label}</Badge>
      {onLinkAccount ? (
        <Button
          type="button"
          variant={view.status === 'error' ? 'default' : 'secondary'}
          controlSize="sm"
          onClick={onLinkAccount}
        >
          {view.hasPersonalLink ? 'Reconnect' : 'Link Slack'}
        </Button>
      ) : null}
    </div>
  );
}

interface PersonalSettingsFooterProps {
  readonly view: SlackPersonalSettingsView;
}

function PersonalSettingsFooter({ view }: PersonalSettingsFooterProps): JSX.Element | null {
  if (view.status === 'error' && view.disconnectedMessage) {
    return (
      <CardNote tone="error" title="Slack disconnected">
        {view.disconnectedMessage}
      </CardNote>
    );
  }
  if (!view.hasPersonalLink) {
    return <CardNote tone="muted">Link your Slack account to show Focus in your status.</CardNote>;
  }
  return null;
}

function PersonalSettingsSkeleton(): JSX.Element {
  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectedAccountsSlackPresence}
      icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
      description="Show when you’re focusing in your Slack status."
      body="padded"
    >
      <Skeleton className="h-6 w-2/3" />
    </SettingsGroup>
  );
}

/** Personal Settings → Connections → Slack panel. */
export function SlackPersonalSettingsSection({
  onLinkAccount,
}: SlackPersonalSettingsSectionProps): JSX.Element {
  const qc = useQueryClient();
  const settingsQ = useApiQuery(slackPersonalSettingsQuery());

  const update = useApiMutation({
    mutationFn: (patch: SlackPersonalSettingsPatch) => patchSlackPersonalSettings(patch),
    onSuccess: (next) => {
      qc.setQueryData(slackQueryKeys.personalSettings(), next);
      void qc.invalidateQueries({ queryKey: slackQueryKeys.presence() });
    },
  });

  const pauseMutation = useApiMutation({
    mutationFn: (paused: boolean) => postSlackPresencePause(paused),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: slackQueryKeys.personalSettings() });
      void qc.invalidateQueries({ queryKey: slackQueryKeys.presence() });
    },
  });

  if (settingsQ.isPending) return <PersonalSettingsSkeleton />;
  if (settingsQ.isError) {
    return (
      <SettingsGroup
        capability={SETTINGS_NODES.connectedAccountsSlackPresence}
        icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
        body="padded"
      >
        <QueryLoadFailure size="panel" title="Slack presence settings" query={settingsQ} />
      </SettingsGroup>
    );
  }

  const view = settingsQ.data;
  const isLinked = view.hasPersonalLink && view.status !== 'error';
  const disabled = !isLinked || update.isPending || pauseMutation.isPending;
  const description = view.workspaceName
    ? `Linked to ${view.workspaceName}.`
    : 'Show when you’re focusing in your Slack status.';

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectedAccountsSlackPresence}
      icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
      description={description}
      action={<PersonalSettingsAction view={view} onLinkAccount={onLinkAccount} />}
      body="rows"
      footer={<PersonalSettingsFooter view={view} />}
    >
      {isLinked ? (
        <>
          <PersonalFocusRows
            view={view}
            disabled={disabled}
            onPatch={(patch) => {
              update.mutate(patch);
            }}
          />
          <PersonalOtherRows
            view={view}
            disabled={disabled}
            onTogglePause={(paused) => {
              pauseMutation.mutate(paused);
            }}
          />
        </>
      ) : null}
    </SettingsGroup>
  );
}
