'use client';

/**
 * `settings` — Org Settings → Connections → Slack channels.
 *
 * @remarks
 * Lists the channels already set up and lets an admin change where their cards appear or remove
 * them. A channel is added from inside it with `/docket channel`, which is how Docket learns which
 * channel it is without asking anyone to type an ID.
 */
import { MessageSquare, Trash2 } from '@docket/ui/icons';
import { Button, DecorativeIcon, Select, Skeleton } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useId } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { useApiMutation, useApiQuery } from '@/lib/query';

import { CardNote } from './card-note';
import { SettingRow } from './setting-row';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';
import {
  BROADCAST_MODE_OPTIONS,
  listBindingsQuery,
  putBinding,
  removeBinding,
  slackBindingQueryKeys,
  type BindingBroadcastMode,
  type BindingView,
  type ChannelActionVars,
  type UpsertBindingPayload,
} from './slack-channel-bindings-client';

/** Props for {@link SlackChannelBindingsSection}. */
export interface SlackChannelBindingsSectionProps {
  /** Active organization ID. */
  readonly orgId: string;
  /** Whether the viewer holds `manage` capability in the organization. */
  readonly canManage: boolean;
}

interface BindingRowProps {
  readonly binding: BindingView;
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly onUpdate: (body: UpsertBindingPayload) => void;
  readonly onRemove: (vars: ChannelActionVars) => void;
}

function buildUpdatePayload(
  binding: BindingView,
  broadcastMode: BindingBroadcastMode,
): UpsertBindingPayload {
  return {
    teamId: binding.teamId,
    channelId: binding.channelId,
    channelName: binding.channelName,
    targetKind: binding.targetKind,
    targetId: binding.targetId,
    broadcastMode,
    canvasEnabled: binding.canvasEnabled,
  };
}

/** Slack withholds a private channel's name, so the row says what it is and links to it. */
function channelTitle(binding: BindingView): string {
  return binding.channelName === 'privategroup' ? 'Private channel' : `#${binding.channelName}`;
}

function channelUrl(binding: BindingView): string {
  const query = new URLSearchParams({ channel: binding.channelId, team: binding.teamId });
  return `https://slack.com/app_redirect?${query.toString()}`;
}

function BindingRowControls({
  binding,
  canManage,
  busy,
  onUpdate,
  onRemove,
}: BindingRowProps): JSX.Element {
  const modeId = useId();

  return (
    <div className="flex min-w-0 items-center gap-3">
      <label htmlFor={modeId} className="sr-only">
        Where task cards appear for {channelTitle(binding)}
      </label>
      {/* `Select` fills its parent, so the width is set here. */}
      <div className="w-72 max-w-full min-w-0">
        <Select
          id={modeId}
          value={binding.broadcastMode}
          disabled={!canManage || busy}
          onChange={(event) => {
            onUpdate(buildUpdatePayload(binding, event.target.value as BindingBroadcastMode));
          }}
        >
          {BROADCAST_MODE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      {canManage ? (
        <Button
          type="button"
          variant="ghost"
          controlSize="sm"
          disabled={busy}
          aria-label={`Remove ${channelTitle(binding)}`}
          onClick={() => {
            onRemove({ channelId: binding.channelId, teamId: binding.teamId });
          }}
        >
          <Trash2 className="size-3.5" aria-hidden="true" />
        </Button>
      ) : null}
    </div>
  );
}

function BindingRow(props: BindingRowProps): JSX.Element {
  const { binding } = props;
  return (
    <SettingRow
      label={
        <a
          href={channelUrl(binding)}
          target="_blank"
          rel="noreferrer noopener"
          className="text-label-large text-on-surface wrap-anywhere hover:underline"
        >
          {channelTitle(binding)}
        </a>
      }
      description={`Saves to ${binding.targetLabel.toLowerCase()} “${binding.targetName}”`}
      trailingLayout="stacked-on-narrow"
      trailing={<BindingRowControls {...props} />}
    />
  );
}

interface AddChannelRowProps {
  readonly teamId: string | null;
}

/** How to add a channel, with the way into Slack where it is done. */
function AddChannelRow({ teamId }: AddChannelRowProps): JSX.Element {
  return (
    <SettingRow
      label="Add a channel"
      description="In that Slack channel, type /docket channel."
      trailing={
        teamId ? (
          <Button asChild variant="secondary" controlSize="sm">
            <a
              href={`https://app.slack.com/client/${encodeURIComponent(teamId)}`}
              target="_blank"
              rel="noreferrer noopener"
            >
              Open Slack
            </a>
          </Button>
        ) : null
      }
    />
  );
}

function BindingsSkeleton(): JSX.Element {
  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectionsSlackBindings}
      icon={<DecorativeIcon icon={MessageSquare} />}
      body="rows"
    >
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    </SettingsGroup>
  );
}

/** Org Settings → Connections → Slack channels panel. */
export function SlackChannelBindingsSection({
  orgId,
  canManage,
}: SlackChannelBindingsSectionProps): JSX.Element {
  const qc = useQueryClient();
  const bindingsQ = useApiQuery(listBindingsQuery(orgId));
  const invalidate = (): void => {
    void qc.invalidateQueries({ queryKey: slackBindingQueryKeys.list(orgId) });
  };
  const upsertMutation = useApiMutation({
    mutationFn: (body: UpsertBindingPayload) => putBinding(orgId, body),
    onSuccess: invalidate,
  });
  const deleteMutation = useApiMutation({
    mutationFn: (vars: ChannelActionVars) => removeBinding(orgId, vars),
    onSuccess: invalidate,
  });
  if (bindingsQ.isPending) return <BindingsSkeleton />;
  if (bindingsQ.isError) {
    return (
      <SettingsGroup
        capability={SETTINGS_NODES.connectionsSlackBindings}
        icon={<DecorativeIcon icon={MessageSquare} />}
        body="padded"
      >
        <QueryLoadFailure size="panel" title="Slack channels" query={bindingsQ} />
      </SettingsGroup>
    );
  }

  const { bindings, teamId } = bindingsQ.data;
  const busy = upsertMutation.isPending || deleteMutation.isPending;

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectionsSlackBindings}
      icon={<DecorativeIcon icon={MessageSquare} />}
      description="Where messages saved from a channel go."
      body="rows"
      footer={
        canManage ? null : <CardNote tone="muted">Only admins can change Slack channels.</CardNote>
      }
    >
      {bindings.map((binding) => (
        <BindingRow
          key={binding.id}
          binding={binding}
          canManage={canManage}
          busy={busy}
          onUpdate={(body) => {
            upsertMutation.mutate(body);
          }}
          onRemove={(vars) => {
            deleteMutation.mutate(vars);
          }}
        />
      ))}
      {canManage ? <AddChannelRow teamId={teamId} /> : null}
    </SettingsGroup>
  );
}
