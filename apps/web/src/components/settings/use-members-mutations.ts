import type {
  InvitationCreatedOut,
  InvitationOut,
  MemberOut,
} from '@docket/identity-access/member-contract';
import { ActorId, RoleId } from '@docket/identity-access/ids';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';

import { api } from '@/lib/api';
import { seedListItem, unwrap, useApiMutation } from '@/lib/query';

import type { InvitePayload } from './invite-form';

/** Details of the most recently created invitation, surfaced for immediate link sharing. */
export interface LastCreatedInvite {
  readonly email: string;
  readonly inviteUrl: string;
}

/**
 * MembersMutationState describes the settings data contract shared by the hook or component.
 *
 * @remarks
 * A failed write is presented as a notice by the mutation that made it, so the state carries
 * only what the rows need to show which write is in flight.
 */
export interface MembersMutationState {
  invite: (payload: InvitePayload) => void;
  changeRole: (actorId: string, roleId: string) => void;
  remove: (actorId: string) => void;
  revoke: (invitationId: string) => void;
  inviting: boolean;
  savingRoleFor: string | null;
  removingFor: string | null;
  revokingFor: string | null;
  lastCreatedInvite: LastCreatedInvite | null;
  clearLastCreatedInvite: () => void;
}

interface MembersBody {
  items: MemberOut[];
  nextCursor?: string;
  total?: number;
}
interface InvitationsBody {
  items: InvitationOut[];
  nextCursor?: string;
  total?: number;
}

function useInviteMemberMutation(
  orgId: string,
  invitationsKey: readonly string[],
  onInvited: (created: LastCreatedInvite) => void,
) {
  const queryClient = useQueryClient();
  return useApiMutation<InvitationCreatedOut, InvitePayload>({
    mutationFn: ({ email, roleId, asGuest, personActorId }: InvitePayload) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members.invitations.$post({
            param: { orgId },
            json: {
              email,
              roleId: RoleId.parse(roleId),
              asGuest,
              ...(personActorId ? { personActorId: ActorId.parse(personActorId) } : {}),
            },
          }),
        'Could not send the invitation.',
      ),
    onSuccess: (created) => {
      seedListItem(queryClient, invitationsKey, created);
      onInvited({ email: created.email, inviteUrl: created.inviteUrl });
    },
    invalidateKeys: [invitationsKey],
    failureTitle: 'Could not send the invitation.',
  });
}

/** useMembersMutations coordinates settings state, loading, and mutations for its screen. */
export function useMembersMutations(
  orgId: string,
  membersKey: readonly string[],
  invitationsKey: readonly string[],
): MembersMutationState {
  const queryClient = useQueryClient();
  const [lastCreatedInvite, setLastCreatedInvite] = useState<LastCreatedInvite | null>(null);
  const inviteMutation = useInviteMemberMutation(orgId, invitationsKey, setLastCreatedInvite);

  const roleMutation = useApiMutation({
    mutationFn: ({ actorId, roleId }: { actorId: string; roleId: string }) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members[':actorId'].$patch({
            param: { orgId, actorId },
            json: { roleId: RoleId.parse(roleId) },
          }),
        'Could not change this member’s role.',
      ),
    onMutate: async ({ actorId, roleId }) => {
      await queryClient.cancelQueries({ queryKey: membersKey as string[] });
      const previous = queryClient.getQueryData<MembersBody>(membersKey);
      queryClient.setQueryData<MembersBody>(membersKey, (current) =>
        current
          ? {
              ...current,
              items: current.items.map((m) =>
                m.actorId === actorId ? { ...m, roleId: RoleId.parse(roleId) } : m,
              ),
            }
          : current,
      );
      return { previous };
    },
    onSuccess: (updated, { actorId }) => {
      queryClient.setQueryData<MembersBody>(membersKey, (current) =>
        current
          ? { ...current, items: current.items.map((m) => (m.actorId === actorId ? updated : m)) }
          : current,
      );
    },
    onError: (_error, _vars, context) => {
      if (context?.previous) queryClient.setQueryData(membersKey as string[], context.previous);
    },
    invalidateKeys: [membersKey],
    failureTitle: 'Could not change this member’s role.',
  });

  const removeMutation = useApiMutation({
    mutationFn: (actorId: string) =>
      unwrap(
        () => api.v1.orgs[':orgId'].members[':actorId'].$delete({ param: { orgId, actorId } }),
        'Could not remove this member.',
      ),
    onMutate: async (actorId) => {
      await queryClient.cancelQueries({ queryKey: membersKey as string[] });
      const previous = queryClient.getQueryData<MembersBody>(membersKey);
      queryClient.setQueryData<MembersBody>(membersKey, (current) =>
        current
          ? { ...current, items: current.items.filter((m) => m.actorId !== actorId) }
          : current,
      );
      return { previous };
    },
    onError: (_error, _actorId, context) => {
      if (context?.previous) queryClient.setQueryData(membersKey as string[], context.previous);
    },
    invalidateKeys: [membersKey],
    failureTitle: 'Could not remove this member.',
  });

  const revokeMutation = useApiMutation({
    mutationFn: (invitationId: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members.invitations[':id'].$delete({
            param: { orgId, id: invitationId },
          }),
        'Could not revoke the invitation.',
      ),
    onMutate: async (invitationId) => {
      await queryClient.cancelQueries({ queryKey: invitationsKey as string[] });
      const previous = queryClient.getQueryData<InvitationsBody>(invitationsKey);
      queryClient.setQueryData<InvitationsBody>(invitationsKey, (current) =>
        current
          ? { ...current, items: current.items.filter((i) => i.id !== invitationId) }
          : current,
      );
      return { previous };
    },
    onError: (_error, _invitationId, context) => {
      if (context?.previous) queryClient.setQueryData(invitationsKey as string[], context.previous);
    },
    invalidateKeys: [invitationsKey],
    failureTitle: 'Could not revoke the invitation.',
  });

  const inviting = inviteMutation.isPending;
  const savingRoleFor = roleMutation.isPending ? roleMutation.variables.actorId : null;
  const removingFor = removeMutation.isPending ? removeMutation.variables : null;
  const revokingFor = revokeMutation.isPending ? revokeMutation.variables : null;

  return {
    invite: (payload) => {
      inviteMutation.mutate(payload);
    },
    changeRole: (actorId, roleId) => {
      roleMutation.mutate({ actorId, roleId });
    },
    remove: (actorId) => {
      removeMutation.mutate(actorId);
    },
    revoke: (invitationId) => {
      revokeMutation.mutate(invitationId);
    },
    inviting,
    savingRoleFor,
    removingFor,
    revokingFor,
    lastCreatedInvite,
    clearLastCreatedInvite: () => {
      setLastCreatedInvite(null);
    },
  };
}
