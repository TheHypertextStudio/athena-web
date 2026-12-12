'use client';

import type { OrgOut, OrgUpdate } from '../../lib/contracts/organization';
import type { VocabularyPreset } from '@docket/work/vocabulary';
import { Field, Input, Select, Skeleton, Textarea } from '@docket/ui/primitives';
import { useEffect, useState, type JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { SettingsGroup } from './settings-group';
import { SETTINGS_NODES } from './settings-capabilities';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useLiveApiQuery } from '@/lib/query';
import { useDebouncedAutosave } from '@/lib/use-debounced-autosave';

import { SettingsImagePicker } from './settings-image-picker';
import { useCanManageOrg } from './use-can-manage-org';
import { SettingsSectionPage } from './settings-section-page';
import { WorkspaceWorkingWeekdays } from './workspace-working-weekdays';

/** Props for the workspace General settings editor. */
export interface WorkspaceGeneralSettingsProps {
  /** Workspace whose user-facing identity is being edited. */
  readonly orgId: string;
}

/** Editable draft derived from the workspace response. */
interface WorkspaceDraft {
  readonly name: string;
  readonly purpose: string;
  readonly avatar: string;
  readonly vocabulary: VocabularyPreset;
}

interface TerminologyPresetOption {
  readonly value: VocabularyPreset;
  readonly label: string;
}

const TERMINOLOGY_PRESETS: readonly TerminologyPresetOption[] = [
  { value: 'startup', label: 'Product and startup' },
  { value: 'nonprofit', label: 'Nonprofit and programs' },
  { value: 'agency', label: 'Agency and client work' },
  { value: 'marketing', label: 'Marketing and campaigns' },
  { value: 'media_production', label: 'Media and production' },
];

/** Convert a workspace response into controlled form values. */
function draftFromWorkspace(workspace: OrgOut): WorkspaceDraft {
  return {
    name: workspace.name,
    purpose: workspace.purpose ?? '',
    avatar: workspace.avatar ?? '',
    vocabulary: workspace.vocabulary.preset,
  };
}

interface WorkspaceIdentityAutosaveInput {
  readonly draft: WorkspaceDraft | null;
  readonly current: WorkspaceDraft | null;
  readonly canEdit: boolean;
  readonly save: (patch: OrgUpdate) => void;
}

/** Keep the existing independent identity-field autosaves separate from the page layout. */
function useWorkspaceIdentityAutosave({
  draft,
  current,
  canEdit,
  save,
}: WorkspaceIdentityAutosaveInput): void {
  useDebouncedAutosave({
    value: draft?.name.trim() ?? '',
    baseline: current?.name,
    ready: canEdit && current !== null,
    save: (name) => {
      if (name) save({ name });
    },
  });
  useDebouncedAutosave({
    value: draft?.purpose.trim() ?? '',
    baseline: current?.purpose,
    ready: canEdit && current !== null,
    save: (purpose) => {
      save({ purpose: purpose || null });
    },
  });
  useDebouncedAutosave({
    value: draft?.vocabulary,
    baseline: current?.vocabulary,
    ready: canEdit && current !== null,
    delayMs: 0,
    save: (vocabulary) => {
      if (vocabulary) save({ vocabulary });
    },
  });
}

interface WorkspaceIdentityFieldsProps {
  readonly orgId: string;
  readonly draft: WorkspaceDraft;
  readonly readOnly: boolean;
  readonly nameInvalid: boolean;
  readonly savedAvatar: string;
  readonly canEdit: boolean;
  readonly savePending: boolean;
  readonly saveSuccess: boolean;
  readonly onUpdate: <K extends keyof WorkspaceDraft>(keyName: K, value: WorkspaceDraft[K]) => void;
  readonly onSaveAvatar: (avatar: string | null) => void;
}

function WorkspaceIdentityFields({
  orgId,
  draft,
  readOnly,
  nameInvalid,
  savedAvatar,
  canEdit,
  savePending,
  saveSuccess,
  onUpdate,
  onSaveAvatar,
}: WorkspaceIdentityFieldsProps): JSX.Element {
  return (
    <>
      <div className="grid gap-5 sm:grid-cols-2">
        <Field
          label="Workspace name"
          className="sm:col-span-2"
          {...(nameInvalid ? { error: 'Workspace name is required.' } : {})}
        >
          <Input
            value={draft.name}
            disabled={readOnly}
            maxLength={120}
            aria-invalid={nameInvalid || undefined}
            onChange={(event) => {
              onUpdate('name', event.target.value);
            }}
          />
        </Field>
        <Field label="Purpose" className="sm:col-span-2">
          <Textarea
            value={draft.purpose}
            disabled={readOnly}
            maxLength={500}
            rows={3}
            placeholder="What is this workspace responsible for?"
            onChange={(event) => {
              onUpdate('purpose', event.target.value);
            }}
            className="w-full resize-y"
          />
        </Field>
        <Field label="Terminology">
          <Select
            value={draft.vocabulary}
            disabled={readOnly}
            onChange={(event) => {
              onUpdate('vocabulary', event.target.value as VocabularyPreset);
            }}
          >
            {TERMINOLOGY_PRESETS.map((preset) => (
              <option key={preset.value} value={preset.value}>
                {preset.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className="sm:col-span-2">
          <WorkspaceWorkingWeekdays orgId={orgId} canEdit={canEdit} />
        </div>
        <div className="sm:col-span-2">
          <SettingsImagePicker
            label="Workspace logo"
            value={draft.avatar}
            fallback={(draft.name.trim()[0] ?? 'W').toUpperCase()}
            disabled={readOnly}
            onChange={(value) => {
              onUpdate('avatar', value);
              if (canEdit && value.trim() !== savedAvatar) {
                onSaveAvatar(value.trim() || null);
              }
            }}
          />
        </div>
      </div>
      <p role="status" aria-live="polite" className="text-on-surface-variant text-body-medium h-4">
        {savePending ? 'Saving…' : saveSuccess ? 'Saved' : ''}
      </p>
    </>
  );
}

/**
 * Edit every safe, user-facing workspace identity attribute.
 *
 * @remarks
 * Identity here means how the workspace *appears*: its name, what it is for, how its work is
 * named, and its logo. Its public web address is not appearance — it is an address, and it lives
 * with the other addresses the workspace answers on, in Settings → Publishing.
 *
 * Each field autosaves independently through {@link useDebouncedAutosave} — the shared seam
 * behind every autosaving field in the app, rather than a page-local reimplementation of it (this
 * page used to carry its own ~90-line `fieldPatch`/`fieldUnchanged`/`commitField` dirty-check,
 * doing by hand exactly what that hook already does). Text fields persist on a quiet debounce; the
 * terminology select and logo picker persist immediately on change. `editing` is the one piece of
 * genuinely page-specific logic left: this page polls the workspace on a 15s live query, and
 * without it a poll landing mid-edit would overwrite whatever the caller hasn't finished typing.
 */
export function WorkspaceGeneralSettings({ orgId }: WorkspaceGeneralSettingsProps): JSX.Element {
  const key = queryKeys.organization(orgId);
  const workspaceQ = useLiveApiQuery(
    apiQueryOptions(
      key,
      () => api.v1.orgs[':orgId'].$get({ param: { orgId } }),
      'Could not load workspace settings.',
    ),
    15_000,
  );
  const { canManage, loading: permissionLoading } = useCanManageOrg(orgId);
  const [draft, setDraft] = useState<WorkspaceDraft | null>(null);
  const [editing, setEditing] = useState(false);

  useEffect(() => {
    if (!workspaceQ.data) return;
    const next = draftFromWorkspace(workspaceQ.data);
    if (editing) {
      if (draft !== null && JSON.stringify(draft) === JSON.stringify(next)) setEditing(false);
      return;
    }
    if (draft === null || JSON.stringify(draft) !== JSON.stringify(next)) setDraft(next);
  }, [draft, editing, workspaceQ.data]);

  const save = useApiMutation<OrgOut, OrgUpdate>({
    mutationFn: (json) =>
      unwrap(
        () => api.v1.orgs[':orgId'].$patch({ param: { orgId }, json }),
        'Could not save workspace settings.',
      ),
    invalidateKeys: [key, queryKeys.orgs()],
  });

  const current = workspaceQ.data ? draftFromWorkspace(workspaceQ.data) : null;
  const canEdit = !permissionLoading && canManage;
  const readOnly = !canEdit;

  /** Update a draft field as the user types (no persistence yet). */
  function update<K extends keyof WorkspaceDraft>(keyName: K, value: WorkspaceDraft[K]): void {
    setDraft((previous) => (previous ? { ...previous, [keyName]: value } : previous));
    setEditing(true);
  }

  useWorkspaceIdentityAutosave({ draft, current, canEdit, save: save.mutate });

  const nameInvalid = draft !== null && draft.name.trim() === '';

  return (
    <SettingsSectionPage
      title="General"
      description="Edit how this workspace appears, how its work is named, and its working calendar."
    >
      {workspaceQ.isError ? (
        <QueryLoadFailure title="Workspace settings" query={workspaceQ} />
      ) : workspaceQ.isPending || draft === null ? (
        /* placeholder: this workspace's saved name, purpose and work-vocabulary overrides — the values
           the form's fields are *for*. The section heading and description render above it. */
        <Skeleton className="h-[34rem] rounded-xl" />
      ) : (
        <SettingsGroup
          capability={SETTINGS_NODES.workspaceGeneral}
          {...(!permissionLoading && !canManage
            ? { description: 'Only workspace owners and admins can change this.' }
            : {})}
        >
          <WorkspaceIdentityFields
            orgId={orgId}
            draft={draft}
            readOnly={readOnly}
            nameInvalid={nameInvalid}
            savedAvatar={current?.avatar ?? ''}
            canEdit={canEdit}
            savePending={save.isPending}
            saveSuccess={save.isSuccess}
            onUpdate={update}
            onSaveAvatar={(avatar) => {
              save.mutate({ avatar });
            }}
          />
        </SettingsGroup>
      )}
    </SettingsSectionPage>
  );
}
