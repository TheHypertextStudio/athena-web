'use client';

import type { MemberOut } from '@docket/identity-access/member-contract';
import { Trash2 } from '@docket/ui/icons';
import { Button, Field, Select } from '@docket/ui/primitives';
import { useState, type JSX, type SyntheticEvent } from 'react';

import type { TeamMemberOut, TeamMemberRole } from '@/lib/contracts/team';
import { api } from '@/lib/api';
import { fetchAllMembers } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, unwrap, useApiListQuery, useApiMutation } from '@/lib/query';

/** Props for {@link TeamMemberManager}. */
export interface TeamMemberManagerProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Team being managed. */
  readonly teamId: string;
  /** Whether the viewer can edit team membership. */
  readonly canManage?: boolean;
  /** Current members of the team. */
  readonly members: readonly TeamMemberOut[];
}

interface TeamMemberUpsertInput {
  readonly actorId: string;
  readonly role: TeamMemberRole;
}

function useTeamMemberMutations(orgId: string, teamId: string, onAdded: () => void) {
  const upsertMember = useApiMutation({
    mutationFn: (payload: TeamMemberUpsertInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].teams[':teamId'].members[':actorId'].$put({
            param: { orgId, teamId, actorId: payload.actorId },
            json: { role: payload.role },
          }),
        'Could not update team membership.',
      ),
    invalidateKeys: [queryKeys.teamMembers(orgId, teamId), queryKeys.teamRosters(orgId)],
    failureTitle: 'Could not update team membership.',
    onSuccess: onAdded,
  });

  const removeMember = useApiMutation({
    mutationFn: (actorId: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].teams[':teamId'].members[':actorId'].$delete({
            param: { orgId, teamId, actorId },
          }),
        'Could not remove person from team.',
      ),
    invalidateKeys: [queryKeys.teamMembers(orgId, teamId), queryKeys.teamRosters(orgId)],
    failureTitle: 'Could not remove person from team.',
  });

  return { upsertMember, removeMember };
}

interface TeamMemberAddFormProps {
  readonly candidates: readonly MemberOut[];
  readonly selectedActorId: string;
  readonly role: TeamMemberRole;
  readonly pending: boolean;
  readonly onActorChange: (value: string) => void;
  readonly onRoleChange: (value: TeamMemberRole) => void;
  readonly onSubmit: (event: SyntheticEvent<HTMLFormElement>) => void;
}

function TeamMemberAddForm({
  candidates,
  selectedActorId,
  role,
  pending,
  onActorChange,
  onRoleChange,
  onSubmit,
}: TeamMemberAddFormProps): JSX.Element {
  return (
    <form onSubmit={onSubmit} className="grid gap-3 sm:grid-cols-[1fr_11rem_auto] sm:items-end">
      <Field label="Person">
        <Select
          aria-label="Person to add to team"
          value={selectedActorId}
          disabled={candidates.length === 0 || pending}
          onChange={(e) => {
            onActorChange(e.target.value);
          }}
        >
          {candidates.length === 0 ? (
            <option value="">All workspace members are already on this team</option>
          ) : (
            candidates.map((candidate) => (
              <option key={candidate.actorId} value={candidate.actorId}>
                {candidate.displayName}
              </option>
            ))
          )}
        </Select>
      </Field>
      <Field label="Team role">
        <Select
          aria-label="Team role"
          value={role}
          onChange={(e) => {
            onRoleChange(e.target.value as TeamMemberRole);
          }}
        >
          <option value="member">Member</option>
          <option value="manager">Manager</option>
          <option value="guest">Guest</option>
        </Select>
      </Field>
      <Button type="submit" variant="secondary" disabled={candidates.length === 0 || pending}>
        {pending ? 'Adding…' : 'Add to team'}
      </Button>
    </form>
  );
}

interface TeamMemberRemoveListProps {
  readonly members: readonly TeamMemberOut[];
  readonly pending: boolean;
  readonly onRemove: (actorId: string) => void;
}

function TeamMemberRemoveList({
  members,
  pending,
  onRemove,
}: TeamMemberRemoveListProps): JSX.Element | null {
  if (members.length === 0) return null;
  return (
    <ul className="flex flex-col gap-1">
      {members.map((member) => (
        <li key={member.actorId} className="flex items-center justify-between py-1.5">
          <span className="text-on-surface text-body-medium">
            {member.displayName} ({member.role})
          </span>
          <Button
            type="button"
            size="sm"
            variant="ghost"
            aria-label={`Remove ${member.displayName} from team`}
            disabled={pending}
            onClick={() => {
              onRemove(member.actorId);
            }}
          >
            <Trash2 className="size-4" aria-hidden="true" />
          </Button>
        </li>
      ))}
    </ul>
  );
}

/** Add or remove workspace members from a team. */
export function TeamMemberManager({
  orgId,
  teamId,
  canManage = true,
  members,
}: TeamMemberManagerProps): JSX.Element | null {
  const orgMembersQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.members(orgId),
      () => fetchAllMembers(api, orgId),
      'Could not load workspace people.',
      { enabled: canManage },
    ),
  );
  const [selectedActorId, setSelectedActorId] = useState('');
  const [role, setRole] = useState<TeamMemberRole>('member');
  const { upsertMember, removeMember } = useTeamMemberMutations(orgId, teamId, () => {
    setSelectedActorId('');
  });

  if (!canManage) return null;

  const memberIds = new Set(members.map((m) => m.actorId));
  const candidates = (orgMembersQ.data?.items ?? []).filter((p) => !memberIds.has(p.actorId));
  const resolvedActorId = selectedActorId !== '' ? selectedActorId : (candidates[0]?.actorId ?? '');

  function handleAdd(event: SyntheticEvent<HTMLFormElement>): void {
    event.preventDefault();
    if (resolvedActorId === '') return;
    upsertMember.mutate({ actorId: resolvedActorId, role });
  }

  return (
    <div className="bg-surface-container-low flex flex-col gap-3 rounded-xl p-4">
      <p className="text-on-surface text-title-small">Manage team roster</p>
      <TeamMemberAddForm
        candidates={candidates}
        selectedActorId={resolvedActorId}
        role={role}
        pending={upsertMember.isPending}
        onActorChange={setSelectedActorId}
        onRoleChange={setRole}
        onSubmit={handleAdd}
      />
      <TeamMemberRemoveList
        members={members}
        pending={removeMember.isPending}
        onRemove={(actorId) => {
          removeMember.mutate(actorId);
        }}
      />
    </div>
  );
}
