'use client';

import { RoleId } from '@docket/identity-access/ids';
import { Plus } from '@docket/ui/icons';
import { Button, Field, Input, Select } from '@docket/ui/primitives';
import { useState, type JSX, type SyntheticEvent } from 'react';

import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';
import type { RoleOption } from './role-control';
import { ROLE_PLAIN_LANGUAGE, asRoleKey } from './roles';

/** Props for {@link AddPersonCard}. */
export interface AddPersonCardProps {
  /** Active organization identifier. */
  readonly orgId: string;
  /** Whether the viewer can add members. */
  readonly canManage?: boolean;
  /** Role choices available for the person. */
  readonly roleOptions: readonly RoleOption[];
  /** Default role id selected when adding someone. */
  readonly defaultRoleId: string | null;
}

interface AddPersonInput {
  readonly displayName: string;
  readonly roleId: string | null;
}

interface AddPersonFormProps {
  readonly displayName: string;
  readonly resolvedRoleId: string;
  readonly roleOptions: readonly RoleOption[];
  readonly pending: boolean;
  readonly onNameChange: (value: string) => void;
  readonly onRoleChange: (value: string) => void;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function AddPersonForm({
  displayName,
  resolvedRoleId,
  roleOptions,
  pending,
  onNameChange,
  onRoleChange,
  onSubmit,
}: AddPersonFormProps): JSX.Element {
  return (
    <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-[1fr_14rem_auto] sm:items-end">
      <Field label="Name">
        <Input
          value={displayName}
          placeholder="Full name"
          maxLength={120}
          onChange={(e) => {
            onNameChange(e.target.value);
          }}
        />
      </Field>
      <Field label="Role">
        <Select
          value={resolvedRoleId}
          onChange={(e) => {
            onRoleChange(e.target.value);
          }}
        >
          {roleOptions.map((option) => {
            const key = asRoleKey(option.key);
            const label = key ? ROLE_PLAIN_LANGUAGE[key].label : option.key;
            return (
              <option key={option.id} value={option.id}>
                {label}
              </option>
            );
          })}
        </Select>
      </Field>
      <Button type="submit" variant="secondary" disabled={!displayName.trim() || pending}>
        <Plus className="size-4" aria-hidden="true" />
        {pending ? 'Adding…' : 'Add person'}
      </Button>
    </form>
  );
}

/** Add a person to the workspace roster without requiring a login account. */
export function AddPersonCard({
  orgId,
  canManage = true,
  roleOptions,
  defaultRoleId,
}: AddPersonCardProps): JSX.Element | null {
  const [displayName, setDisplayName] = useState('');
  const [roleId, setRoleId] = useState(defaultRoleId ?? roleOptions[0]?.id ?? '');

  const addPerson = useApiMutation({
    mutationFn: (payload: AddPersonInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members.$post({
            param: { orgId },
            json: {
              displayName: payload.displayName,
              ...(payload.roleId ? { roleId: RoleId.parse(payload.roleId) } : {}),
            },
          }),
        'Could not add this person to the workspace.',
      ),
    invalidateKeys: [queryKeys.members(orgId)],
    failureTitle: 'Could not add this person to the workspace.',
    onSuccess: () => {
      setDisplayName('');
    },
  });

  if (!canManage) return null;

  const fallbackRoleId = defaultRoleId ?? roleOptions[0]?.id ?? '';
  const resolvedRoleId = roleId !== '' ? roleId : fallbackRoleId;

  function handleSubmit(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    const trimmed = displayName.trim();
    if (trimmed === '') return;
    addPerson.mutate({
      displayName: trimmed,
      roleId: resolvedRoleId !== '' ? resolvedRoleId : null,
    });
  }

  return (
    <section className="bg-surface-container-low flex flex-col gap-3 rounded-xl p-5">
      <div>
        <h2 className="text-title-medium text-on-surface">Add a person without an account</h2>
        <p className="text-on-surface-variant text-body-medium">
          Track volunteers, contractors, or external collaborators who should appear on rosters and
          task assignments without signing in.
        </p>
      </div>
      <AddPersonForm
        displayName={displayName}
        resolvedRoleId={resolvedRoleId}
        roleOptions={roleOptions}
        pending={addPerson.isPending}
        onNameChange={setDisplayName}
        onRoleChange={setRoleId}
        onSubmit={handleSubmit}
      />
    </section>
  );
}
