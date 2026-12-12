'use client';

import { Button, ControlGroup, Field, Input, Select, Stack, Text } from '@docket/ui/primitives';
import { type JSX, type SyntheticEvent, useState } from 'react';

import { QueryErrorBanner } from '@/components/admin-feedback';
import { AdminSection } from '@/components/admin-page';
import { ConfirmButton } from '@/components/confirm-button';
import { api } from '@/lib/api';
import { STALE, apiQueryOptions, queryKeys, useApiMutation, useApiQuery } from '@/lib/query';
import type { AdminStaff, AdminUser } from '@/lib/types';
import { useDebounced } from '@/lib/use-debounced';

type GrantableRole = 'support' | 'finance' | 'superadmin';

const ROLES: readonly { readonly value: GrantableRole; readonly label: string }[] = [
  { value: 'support', label: 'Support' },
  { value: 'finance', label: 'Finance' },
  { value: 'superadmin', label: 'Superadmin' },
];

function userSearchDef(search: string, enabled: boolean) {
  return apiQueryOptions(
    queryKeys.userList({ search }),
    () =>
      api.admin.users.$get({
        query: {
          ...(search ? { search } : {}),
          limit: '8',
          offset: '0',
        },
      }),
    'Could not search users.',
    { staleTime: STALE.volatile, enabled },
  );
}

/** Superadmin form granting staff operator access to an existing user account. */
export function GrantOperatorForm(): JSX.Element {
  const [search, setSearch] = useState('');
  const [selectedUserId, setSelectedUserId] = useState('');
  const [role, setRole] = useState<GrantableRole>('support');
  const [feedback, setFeedback] = useState<string | null>(null);
  const debounced = useDebounced(search.trim(), 250);

  const users = useApiQuery(userSearchDef(debounced, debounced.length >= 2));
  const grant = useApiMutation(
    (variables: { readonly userId: string; readonly role: GrantableRole }) =>
      api.admin.staff.$post({ json: { userId: variables.userId, role: variables.role } }),
    'Could not grant operator access.',
    {
      invalidates: [queryKeys.staff(), queryKeys.session()],
      onSuccess: () => {
        setSearch('');
        setSelectedUserId('');
        setFeedback('Operator access granted.');
      },
    },
  );

  function submit(event: SyntheticEvent): void {
    event.preventDefault();
    const trimmed = selectedUserId.trim();
    if (!trimmed) return;
    setFeedback(null);
    grant.mutate({ userId: trimmed, role });
  }

  return (
    <AdminSection
      title="Grant operator access"
      description="Search for an existing account or paste its user ID to grant a manual staff role."
    >
      {grant.error ? (
        <QueryErrorBanner error={grant.error} fallback="Could not grant operator access." />
      ) : null}
      {feedback ? (
        <Text as="p" token="body-medium" tone="muted" role="status">
          {feedback}
        </Text>
      ) : null}
      <form onSubmit={submit} className="space-y-3">
        <GrantOperatorFields
          search={search}
          selectedUserId={selectedUserId}
          role={role}
          onSearchChange={setSearch}
          onUserIdChange={setSelectedUserId}
          onRoleChange={setRole}
        />
        <MatchingAccountsPicker
          matches={users.data?.items ?? []}
          selectedUserId={selectedUserId}
          onSelect={setSelectedUserId}
        />
        <ControlGroup>
          <Button type="submit" disabled={grant.isPending || selectedUserId.trim().length === 0}>
            {grant.isPending ? 'Granting…' : 'Grant access'}
          </Button>
        </ControlGroup>
      </form>
    </AdminSection>
  );
}

function GrantOperatorFields({
  search,
  selectedUserId,
  role,
  onSearchChange,
  onUserIdChange,
  onRoleChange,
}: {
  readonly search: string;
  readonly selectedUserId: string;
  readonly role: GrantableRole;
  readonly onSearchChange: (next: string) => void;
  readonly onUserIdChange: (next: string) => void;
  readonly onRoleChange: (next: GrantableRole) => void;
}): JSX.Element {
  return (
    <div className="grid gap-3 @xl:grid-cols-3">
      <Field label="Find user by email or name">
        <Input
          id="operator-user-search"
          placeholder="Search name or email…"
          value={search}
          onChange={(event) => {
            onSearchChange(event.target.value);
          }}
        />
      </Field>
      <Field label="User ID">
        <Input
          id="operator-user-id"
          placeholder="usr_…"
          value={selectedUserId}
          onChange={(event) => {
            onUserIdChange(event.target.value);
          }}
        />
      </Field>
      <Field label="Tier">
        <Select
          id="operator-role-select"
          value={role}
          onChange={(event) => {
            onRoleChange(event.target.value as GrantableRole);
          }}
        >
          {ROLES.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

function MatchingAccountsPicker({
  matches,
  selectedUserId,
  onSelect,
}: {
  readonly matches: readonly AdminUser[];
  readonly selectedUserId: string;
  readonly onSelect: (id: string) => void;
}): JSX.Element | null {
  if (matches.length === 0) return null;
  return (
    <Stack gap={1}>
      <Text as="p" token="label-medium" tone="muted">
        Matching accounts
      </Text>
      <ControlGroup wrap>
        {matches.map((u) => (
          <Button
            key={u.id}
            type="button"
            variant={selectedUserId === u.id ? 'default' : 'secondary'}
            controlSize="sm"
            onClick={() => {
              onSelect(u.id);
            }}
          >
            {u.name || u.email} ({u.email})
          </Button>
        ))}
      </ControlGroup>
    </Stack>
  );
}

/** Per-row revoke control for manually granted operators (superadmin only, never self-revoke). */
export function OperatorRowActions({
  operator,
  canManage,
  currentUserId,
}: {
  readonly operator: AdminStaff;
  readonly canManage: boolean;
  readonly currentUserId: string | null;
}): JSX.Element | null {
  const revoke = useApiMutation(
    (staffId: string) => api.admin.staff[':id'].$delete({ param: { id: staffId } }),
    'Could not revoke operator access.',
    { invalidates: [queryKeys.staff(), queryKeys.session()] },
  );

  if (!canManage || operator.managedBy !== 'manual' || operator.userId === currentUserId) {
    return null;
  }

  return (
    <ConfirmButton
      label={revoke.isPending ? 'Revoking…' : 'Revoke'}
      disabled={revoke.isPending}
      title="Revoke operator access?"
      description={`${operator.userName || operator.userEmail} loses staff access immediately. They retain their regular Docket account.`}
      confirmLabel="Revoke access"
      onConfirm={() => {
        revoke.mutate(operator.id);
      }}
    />
  );
}
