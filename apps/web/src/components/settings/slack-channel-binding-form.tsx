'use client';

/**
 * `settings` — Form for binding a Slack channel to one Docket work object.
 */
import { EntitySelect, type PickerOption } from '@docket/ui/components';
import { Badge, Button, Input, Select, Switch } from '@docket/ui/primitives';
import { type JSX, useId, useMemo, useState } from 'react';

import {
  BROADCAST_MODE_OPTIONS,
  TARGET_KIND_LABELS,
  TARGET_KINDS,
  type BindingBroadcastMode,
  type BindingTargetKind,
  type BindingTargetOption,
  type UpsertBindingPayload,
} from './slack-channel-bindings-client';

/** Props for {@link AddBindingForm}. */
export interface AddBindingFormProps {
  readonly targets: readonly BindingTargetOption[];
  readonly defaultTeamId: string | null;
  readonly hasPaidCanvasPlan: boolean;
  readonly busy: boolean;
  readonly onSubmit: (body: UpsertBindingPayload) => void;
}

function kindDisplayLabel(
  targets: readonly BindingTargetOption[],
  kind: BindingTargetKind,
): string {
  const match = targets.find((entry) => entry.kind === kind);
  return match?.label ?? TARGET_KIND_LABELS[kind];
}

interface ChannelIdentityFieldsProps {
  readonly channelId: string;
  readonly channelName: string;
  readonly onChannelIdChange: (value: string) => void;
  readonly onChannelNameChange: (value: string) => void;
}

function ChannelIdentityFields({
  channelId,
  channelName,
  onChannelIdChange,
  onChannelNameChange,
}: ChannelIdentityFieldsProps): JSX.Element {
  const channelIdField = useId();
  const channelNameField = useId();
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={channelIdField} className="text-label-medium text-on-surface-variant">
          Slack channel ID
        </label>
        <Input
          id={channelIdField}
          value={channelId}
          placeholder="C0123ABCDEF"
          className="font-mono"
          onChange={(event) => {
            onChannelIdChange(event.target.value);
          }}
        />
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={channelNameField} className="text-label-medium text-on-surface-variant">
          Channel name
        </label>
        <Input
          id={channelNameField}
          value={channelName}
          placeholder="q1-launch"
          onChange={(event) => {
            onChannelNameChange(event.target.value);
          }}
        />
      </div>
    </>
  );
}

interface TargetPickerFieldsProps {
  readonly targets: readonly BindingTargetOption[];
  readonly targetKind: BindingTargetKind;
  readonly targetId: string;
  readonly onKindChange: (kind: BindingTargetKind) => void;
  readonly onTargetChange: (id: string) => void;
}

function TargetPickerFields({
  targets,
  targetKind,
  targetId,
  onKindChange,
  onTargetChange,
}: TargetPickerFieldsProps): JSX.Element {
  const kindField = useId();
  const targetField = useId();
  const pickerOptions = useMemo<PickerOption[]>(
    () =>
      targets
        .filter((entry) => entry.kind === targetKind)
        .map((entry) => ({ value: entry.id, label: entry.name })),
    [targets, targetKind],
  );
  const label = kindDisplayLabel(targets, targetKind);

  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={kindField} className="text-label-medium text-on-surface-variant">
          Target type
        </label>
        <Select
          id={kindField}
          value={targetKind}
          onChange={(event) => {
            onKindChange(event.target.value as BindingTargetKind);
          }}
        >
          {TARGET_KINDS.map((kind) => (
            <option key={kind} value={kind}>
              {kindDisplayLabel(targets, kind)}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex flex-col gap-1">
        <label htmlFor={targetField} className="text-label-medium text-on-surface-variant">
          Bound work object
        </label>
        <EntitySelect
          id={targetField}
          options={pickerOptions}
          value={targetId || null}
          placeholder={`Select ${label}`}
          searchPlaceholder={`Search ${label.toLowerCase()}s…`}
          emptyText={`No public ${label.toLowerCase()}s available.`}
          onChange={onTargetChange}
        />
      </div>
    </>
  );
}

interface AddBindingControlsProps {
  readonly broadcastMode: BindingBroadcastMode;
  readonly canvasEnabled: boolean;
  readonly hasPaidCanvasPlan: boolean;
  readonly busy: boolean;
  readonly canSave: boolean;
  readonly onModeChange: (mode: BindingBroadcastMode) => void;
  readonly onCanvasChange: (enabled: boolean) => void;
  readonly onSave: () => void;
}

function AddBindingControls({
  broadcastMode,
  canvasEnabled,
  hasPaidCanvasPlan,
  busy,
  canSave,
  onModeChange,
  onCanvasChange,
  onSave,
}: AddBindingControlsProps): JSX.Element {
  const modeField = useId();
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor={modeField} className="text-label-medium text-on-surface-variant">
          Anchor Card broadcast mode
        </label>
        <Select
          id={modeField}
          value={broadcastMode}
          onChange={(event) => {
            onModeChange(event.target.value as BindingBroadcastMode);
          }}
        >
          {BROADCAST_MODE_OPTIONS.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </Select>
      </div>
      <div className="flex items-end justify-between gap-2 pb-1">
        <div className="flex items-center gap-2">
          <Switch
            aria-label="Enable living read-only Canvas"
            checked={hasPaidCanvasPlan && canvasEnabled}
            disabled={!hasPaidCanvasPlan || busy}
            onCheckedChange={onCanvasChange}
          />
          <span className="text-body-small text-on-surface">Maintain read-only channel Canvas</span>
          {!hasPaidCanvasPlan ? <Badge variant="secondary">Docket Pro</Badge> : null}
        </div>
        <Button
          type="button"
          controlSize="sm"
          disabled={!canSave}
          onClick={handleSaveClick(onSave)}
        >
          Bind channel
        </Button>
      </div>
    </>
  );
}

function handleSaveClick(onSave: () => void): () => void {
  return () => {
    onSave();
  };
}

/** Form for creating or replacing one Slack channel-to-work-object binding. */
export function AddBindingForm({
  targets,
  defaultTeamId,
  hasPaidCanvasPlan,
  busy,
  onSubmit,
}: AddBindingFormProps): JSX.Element {
  const [channelId, setChannelId] = useState('');
  const [channelName, setChannelName] = useState('');
  const [targetKind, setTargetKind] = useState<BindingTargetKind>('project');
  const [targetId, setTargetId] = useState('');
  const [broadcastMode, setBroadcastMode] = useState<BindingBroadcastMode>('contextual');
  const [canvasEnabled, setCanvasEnabled] = useState(false);

  const matchingTarget = targets.some(
    (entry) => entry.kind === targetKind && entry.id === targetId,
  );
  const canSave =
    channelId.trim().length > 0 && channelName.trim().length > 0 && matchingTarget && !busy;

  const handleSave = (): void => {
    if (!canSave) return;
    onSubmit({
      ...(defaultTeamId ? { teamId: defaultTeamId } : {}),
      channelId: channelId.trim(),
      channelName: channelName.trim().replace(/^#+/, ''),
      targetKind,
      targetId,
      broadcastMode,
      canvasEnabled: hasPaidCanvasPlan ? canvasEnabled : false,
    });
    setChannelId('');
    setChannelName('');
    setTargetId('');
    setCanvasEnabled(false);
  };

  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <ChannelIdentityFields
          channelId={channelId}
          channelName={channelName}
          onChannelIdChange={setChannelId}
          onChannelNameChange={setChannelName}
        />
        <TargetPickerFields
          targets={targets}
          targetKind={targetKind}
          targetId={matchingTarget ? targetId : ''}
          onKindChange={(kind) => {
            setTargetKind(kind);
            setTargetId('');
          }}
          onTargetChange={setTargetId}
        />
        <AddBindingControls
          broadcastMode={broadcastMode}
          canvasEnabled={canvasEnabled}
          hasPaidCanvasPlan={hasPaidCanvasPlan}
          busy={busy}
          canSave={canSave}
          onModeChange={setBroadcastMode}
          onCanvasChange={setCanvasEnabled}
          onSave={handleSave}
        />
      </div>
    </div>
  );
}
