'use client';

/**
 * `settings` — Org Settings → Connections → Slack channel bindings and living Canvases.
 *
 * @remarks
 * Lets org admins bind one Slack channel to one Project, Initiative, Program, or Team, choose
 * the Anchor Card broadcast mode (`Contextual (default)`, `Always broadcast`, `Always thread`),
 * and toggle read-only living Channel Canvases. Capture-default bindings stay editable on Free;
 * Canvas refresh shows a Docket Pro gate linking to billing when the org lacks a paid plan.
 */
import { MessageSquare, RefreshCw, Trash2 } from '@docket/ui/icons';
import { Badge, Button, DecorativeIcon, Select, Skeleton, Switch } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useId } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { useApiMutation, useApiQuery } from '@/lib/query';

import { CardNote } from './card-note';
import { ProductRequiredNotice } from './product-required-notice';
import { SettingRow } from './setting-row';
import { SETTINGS_NODES } from './settings-capabilities';
import { SettingsGroup } from './settings-group';
import { AddBindingForm } from './slack-channel-binding-form';
import {
  BROADCAST_MODE_OPTIONS,
  listBindingsQuery,
  listTargetsQuery,
  putBinding,
  removeBinding,
  slackBindingQueryKeys,
  triggerCanvasSync,
  type BindingBroadcastMode,
  type BindingTargetOption,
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
  readonly hasPaidCanvasPlan: boolean;
  readonly busy: boolean;
  readonly onUpdate: (body: UpsertBindingPayload) => void;
  readonly onSyncCanvas: (vars: ChannelActionVars) => void;
  readonly onRemove: (vars: ChannelActionVars) => void;
}

function buildUpdatePayload(
  binding: BindingView,
  overrides: Partial<Pick<UpsertBindingPayload, 'broadcastMode' | 'canvasEnabled'>>,
): UpsertBindingPayload {
  return {
    teamId: binding.teamId,
    channelId: binding.channelId,
    channelName: binding.channelName,
    targetKind: binding.targetKind,
    targetId: binding.targetId,
    broadcastMode: overrides.broadcastMode ?? binding.broadcastMode,
    canvasEnabled: overrides.canvasEnabled ?? binding.canvasEnabled,
  };
}

function BindingRowControls({
  binding,
  canManage,
  hasPaidCanvasPlan,
  busy,
  onUpdate,
  onSyncCanvas,
  onRemove,
}: BindingRowProps): JSX.Element {
  const modeId = useId();
  const canvasSwitchDisabled = !canManage || busy || (!hasPaidCanvasPlan && !binding.canvasEnabled);

  return (
    <div className="flex flex-wrap items-center gap-3">
      <label htmlFor={modeId} className="sr-only">
        Anchor Card broadcast mode for #{binding.channelName}
      </label>
      <Select
        id={modeId}
        value={binding.broadcastMode}
        disabled={!canManage || busy}
        className="w-44"
        onChange={(event) => {
          onUpdate(
            buildUpdatePayload(binding, {
              broadcastMode: event.target.value as BindingBroadcastMode,
            }),
          );
        }}
      >
        {BROADCAST_MODE_OPTIONS.map((option) => (
          <option key={option.value} value={option.value}>
            {option.label}
          </option>
        ))}
      </Select>
      <div className="flex items-center gap-1.5">
        <span className="text-label-medium text-on-surface-variant">Canvas</span>
        <Switch
          aria-label={`Read-only Canvas sync for #${binding.channelName}`}
          checked={binding.canvasEnabled}
          disabled={canvasSwitchDisabled}
          onCheckedChange={(checked) => {
            onUpdate(buildUpdatePayload(binding, { canvasEnabled: checked }));
          }}
        />
      </div>
      {canManage && binding.canvasEnabled && hasPaidCanvasPlan ? (
        <Button
          type="button"
          variant="secondary"
          controlSize="sm"
          disabled={busy}
          onClick={() => {
            onSyncCanvas({ channelId: binding.channelId, teamId: binding.teamId });
          }}
        >
          <RefreshCw className="size-3.5" aria-hidden="true" />
          Sync Canvas
        </Button>
      ) : null}
      {canManage ? (
        <Button
          type="button"
          variant="ghost"
          controlSize="sm"
          disabled={busy}
          aria-label={`Remove binding for #${binding.channelName}`}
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
  const canvasLabel = binding.canvasId ? 'Canvas synced' : 'Canvas pending';
  return (
    <SettingRow
      label={
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-label-large text-on-surface font-mono">#{binding.channelName}</span>
          <Badge variant="secondary">
            {binding.targetLabel}: {binding.targetName}
          </Badge>
          {binding.canvasEnabled ? <Badge variant="outline">{canvasLabel}</Badge> : null}
        </div>
      }
      description="Pre-fills Quick Capture destination and controls Anchor Card placement for this channel."
      trailingLayout="stacked-on-narrow"
      trailing={<BindingRowControls {...props} />}
    />
  );
}

function BindingsSkeleton(): JSX.Element {
  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectionsSlackBindings}
      icon={<DecorativeIcon icon={MessageSquare} />}
      description="Bind Slack channels to a Project, Initiative, Program, or Team."
      body="rows"
    >
      <div className="flex flex-col gap-3 p-4">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    </SettingsGroup>
  );
}

interface BindingsFooterProps {
  readonly orgId: string;
  readonly hasPaidCanvasPlan: boolean;
  readonly canManage: boolean;
}

function BindingsFooter({
  orgId,
  hasPaidCanvasPlan,
  canManage,
}: BindingsFooterProps): JSX.Element | null {
  if (hasPaidCanvasPlan && canManage) return null;
  return (
    <div className="flex flex-col gap-3">
      {!hasPaidCanvasPlan ? (
        <ProductRequiredNotice
          orgId={orgId}
          title="Living channel Canvases require Docket Pro"
          body="Capture defaults and Anchor Card broadcast rules work on every plan. Upgrade to Docket Pro to maintain read-only status Canvases in bound Slack channels."
        />
      ) : null}
      {!canManage ? (
        <CardNote tone="muted">Only org admins can add or edit Slack channel bindings.</CardNote>
      ) : null}
    </div>
  );
}

interface BindingsListBodyProps {
  readonly bindings: readonly BindingView[];
  readonly targets: readonly BindingTargetOption[];
  readonly teamId: string | null;
  readonly hasPaidCanvasPlan: boolean;
  readonly canManage: boolean;
  readonly busy: boolean;
  readonly onUpsert: (body: UpsertBindingPayload) => void;
  readonly onSyncCanvas: (vars: ChannelActionVars) => void;
  readonly onRemove: (vars: ChannelActionVars) => void;
}

function BindingsListBody({
  bindings,
  targets,
  teamId,
  hasPaidCanvasPlan,
  canManage,
  busy,
  onUpsert,
  onSyncCanvas,
  onRemove,
}: BindingsListBodyProps): JSX.Element {
  return (
    <>
      {bindings.length === 0 ? (
        <SettingRow
          label="No channels bound yet"
          description="Bind a Slack channel below to pre-select its destination in Quick Capture and manage Anchor Card placement."
        />
      ) : (
        bindings.map((binding) => (
          <BindingRow
            key={binding.id}
            binding={binding}
            canManage={canManage}
            hasPaidCanvasPlan={hasPaidCanvasPlan}
            busy={busy}
            onUpdate={onUpsert}
            onSyncCanvas={onSyncCanvas}
            onRemove={onRemove}
          />
        ))
      )}
      {canManage ? (
        <AddBindingForm
          targets={targets}
          defaultTeamId={teamId}
          hasPaidCanvasPlan={hasPaidCanvasPlan}
          busy={busy}
          onSubmit={onUpsert}
        />
      ) : null}
    </>
  );
}

/** Org Settings → Connections → Slack channel bindings and Canvas management panel. */
export function SlackChannelBindingsSection({
  orgId,
  canManage,
}: SlackChannelBindingsSectionProps): JSX.Element {
  const qc = useQueryClient();
  const bindingsQ = useApiQuery(listBindingsQuery(orgId));
  const targetsQ = useApiQuery(listTargetsQuery(orgId));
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
  const syncMutation = useApiMutation({
    mutationFn: (vars: ChannelActionVars) => triggerCanvasSync(orgId, vars),
    onSuccess: invalidate,
  });

  if (bindingsQ.isPending || targetsQ.isPending) return <BindingsSkeleton />;
  if (bindingsQ.isError) {
    return (
      <SettingsGroup
        capability={SETTINGS_NODES.connectionsSlackBindings}
        icon={<DecorativeIcon icon={MessageSquare} />}
        body="padded"
      >
        <QueryLoadFailure size="panel" title="Channel bindings" query={bindingsQ} />
      </SettingsGroup>
    );
  }

  const { bindings, hasPaidCanvasPlan, teamId } = bindingsQ.data;
  const targets: readonly BindingTargetOption[] = targetsQ.data?.targets ?? [];
  const busy = upsertMutation.isPending || deleteMutation.isPending || syncMutation.isPending;

  return (
    <SettingsGroup
      capability={SETTINGS_NODES.connectionsSlackBindings}
      icon={<DecorativeIcon icon={MessageSquare} />}
      description="Each Slack channel binds to one Docket work object for Quick Capture defaults, Anchor Card placement, and optional read-only Canvases."
      body="rows"
      footer={
        <BindingsFooter orgId={orgId} hasPaidCanvasPlan={hasPaidCanvasPlan} canManage={canManage} />
      }
    >
      <BindingsListBody
        bindings={bindings}
        targets={targets}
        teamId={teamId}
        hasPaidCanvasPlan={hasPaidCanvasPlan}
        canManage={canManage}
        busy={busy}
        onUpsert={(body) => {
          upsertMutation.mutate(body);
        }}
        onSyncCanvas={(vars) => {
          syncMutation.mutate(vars);
        }}
        onRemove={(vars) => {
          deleteMutation.mutate(vars);
        }}
      />
    </SettingsGroup>
  );
}
