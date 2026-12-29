'use client';

/**
 * `settings` — Personal Settings → Connections → Slack.
 *
 * @remarks
 * Owns the caller's personal `xoxp-` Slack grant status, Focus status and DND snooze toggles,
 * Focus privacy level bounded by the organization ceiling, personal-workspace title disclosure
 * opt-in, Work Schedule and saved Places sync toggle, and personal capture emoji override.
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
import {
  COMMON_CAPTURE_EMOJIS,
  formatEmojiLabel,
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

interface PersonalEmojiEditorProps {
  readonly value: string | null;
  readonly defaultEmoji: string;
  readonly disabled: boolean;
  readonly onSave: (emoji: string | null) => void;
}

function PersonalEmojiEditor({
  value,
  defaultEmoji,
  disabled,
  onSave,
}: PersonalEmojiEditorProps): JSX.Element {
  const inputId = useId();
  const listId = useId();
  const [draft, setDraft] = useState(value ?? '');
  const trimmed = draft.trim();
  const dirty = (trimmed || null) !== value;

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label htmlFor={inputId} className="sr-only">
        Personal capture emoji override
      </label>
      <Input
        id={inputId}
        list={listId}
        value={draft}
        disabled={disabled}
        placeholder={defaultEmoji}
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
          onSave(trimmed.length > 0 ? trimmed : null);
        }}
      >
        {trimmed.length > 0 ? 'Save' : 'Use default'}
      </Button>
    </div>
  );
}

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
    'Up to project name';

  return (
    <SettingRow
      label={
        <label htmlFor={privacyId} className="text-label-large text-on-surface">
          Focus status detail
        </label>
      }
      description={`Limited by workspace ceiling (${ceilingLabel}). Options above that limit stay unavailable.`}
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
          <option value={DEFAULT_OPTION_VALUE}>Workspace default ({ceilingLabel})</option>
          {SLACK_PRIVACY_OPTIONS.map((option) => {
            const blocked = SLACK_PRIVACY_RANK[option.value] > ceilingRank;
            return (
              <option key={option.value} value={option.value} disabled={blocked}>
                {option.personalLabel}
                {blocked ? ' (blocked by org)' : ''}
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
        label="Focus status sync"
        description="Set your Slack status with an expiration timestamp when an Immersive Focus session or pinned timebox starts."
        trailing={
          <Switch
            aria-label="Focus status sync"
            checked={view.settings.focusStatusEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onPatch({ focusStatusEnabled: checked });
            }}
          />
        }
      />
      <SettingRow
        label="Do Not Disturb during Focus"
        description="Snooze Slack notifications for the duration of Focus sessions and end snooze on pause or completion."
        trailing={
          <Switch
            aria-label="Do Not Disturb during Focus"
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
        label="Show personal task titles"
        description="Personal workspace tasks default to Focusing. Turn this on to share their project or task name in Slack."
        trailing={
          <Switch
            aria-label="Show personal task titles"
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
  readonly onPatch: (patch: SlackPersonalSettingsPatch) => void;
  readonly onTogglePause: (paused: boolean) => void;
}

function PersonalOtherRows({
  view,
  disabled,
  onPatch,
  onTogglePause,
}: PersonalOtherRowsProps): JSX.Element {
  return (
    <>
      <SettingRow
        label="Work schedule and Places sync"
        description="Project dated days off and active saved Places to Slack status. Edits in Slack never alter Docket."
        trailing={
          <Switch
            aria-label="Work schedule and Places sync"
            checked={view.settings.workScheduleSyncEnabled}
            disabled={disabled}
            onCheckedChange={(checked) => {
              onPatch({ workScheduleSyncEnabled: checked });
            }}
          />
        }
      />
      <SettingRow
        label="Personal capture emoji"
        description={`Override the workspace capture emoji (${formatEmojiLabel(view.defaultCaptureEmoji)}) with any standard or custom emoji.`}
        trailingLayout="stacked-on-narrow"
        trailing={
          <PersonalEmojiEditor
            key={view.settings.personalCaptureEmoji ?? ''}
            value={view.settings.personalCaptureEmoji}
            defaultEmoji={view.defaultCaptureEmoji}
            disabled={disabled}
            onSave={(emoji) => {
              onPatch({ personalCaptureEmoji: emoji });
            }}
          />
        }
      />
      <SettingRow
        label="Pause presence sync"
        description={
          view.settings.paused
            ? 'Outward status updates are paused.'
            : 'Temporarily stop status updates and clear any active Focus status.'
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
            {view.settings.paused ? 'Resume sync' : 'Pause sync'}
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
  if (!view.hasPersonalToken) return { variant: 'secondary', label: 'Not linked' };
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
          {view.hasPersonalToken ? 'Reconnect' : 'Link Slack'}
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
  if (!view.hasPersonalToken) {
    return (
      <CardNote tone="muted">
        Link your personal Slack account to sync Focus status, DND snooze, and Work Schedule
        changes.
      </CardNote>
    );
  }
  return null;
}

function PersonalSettingsSkeleton(): JSX.Element {
  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectedAccountsSlackPresence}
      icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
      description="Sync Immersive Focus, Work Schedule, and saved Places to your Slack status."
      body="rows"
    >
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-full" />
        <Skeleton className="h-10 w-2/3" />
      </div>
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
  const disabled =
    !view.hasPersonalToken ||
    view.status === 'error' ||
    update.isPending ||
    pauseMutation.isPending;
  const description = view.workspaceName
    ? `Personal link for ${view.workspaceName}.`
    : 'Sync Immersive Focus, Work Schedule, and saved Places to your Slack status.';

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectedAccountsSlackPresence}
      icon={<DecorativeIcon icon={MessageSquare} className="[&>svg]:size-4" />}
      description={description}
      action={<PersonalSettingsAction view={view} onLinkAccount={onLinkAccount} />}
      body="rows"
      footer={<PersonalSettingsFooter view={view} />}
    >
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
        onPatch={(patch) => {
          update.mutate(patch);
        }}
        onTogglePause={(paused) => {
          pauseMutation.mutate(paused);
        }}
      />
    </SettingsGroup>
  );
}
