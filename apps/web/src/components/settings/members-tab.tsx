'use client';

/**
 * `settings` — the Members & Access tab (the primary Settings sub-area).
 *
 * @remarks
 * Owns its own data: the org's human members, its seeded roles (to resolve plain-language role
 * options and the default "member" role), and its pending invitations. It renders:
 *
 * - an {@link InviteForm} (email + plain-language role + "invite as guest") that posts an
 *   invitation and prepends it to the pending list;
 * - the member list, each row carrying an {@link ActorAvatar}, name, a "Guest" badge for guests,
 *   an editable plain-language {@link RoleControl}, and a remove action;
 * - the {@link InvitationsList} of pending invitations with per-row revoke.
 *
 * Mutations are optimistic-with-rollback only where safe; role changes and removals re-read the
 * affected entity's server result. The org's last-owner guard is enforced server-side — its
 * `409` is surfaced verbatim as a banner so the owner understands why the action was refused.
 * Whether the caller can manage is derived from the caller's own role (`owner`/`admin` ⇒ manage);
 * non-managers see a read-only list.
 *
 * Data is fetched at runtime, so the production build needs no running server.
 */
import type { MemberOut } from '@docket/identity-access/member-contract';
import type { RoleOut } from '../../lib/contracts/role';
import { EmptyState, InlineBanner } from '@docket/ui/components';
import { Button, Skeleton } from '@docket/ui/primitives';
import { Check, Copy, Link as LinkIcon, Users } from '@docket/ui/icons';
import type { JSX } from 'react';
import { useCallback, useMemo, useState } from 'react';

import { useSession } from '@/lib/auth-client';
import { api } from '@/lib/api';
import { fetchAllInvitations, fetchAllMembers, fetchAllRoles } from '@/lib/org-collection-pages';
import { STALE, apiQueryOptions, queryKeys, useApiListQuery, useLiveApiQuery } from '@/lib/query';

import { QueryLoadFailure } from '@/components/feedback';
import { AddPersonCard } from './add-person-card';
import { SettingsGroup } from './settings-group';
import { SETTINGS_NODES } from './settings-capabilities';
import { InviteForm } from './invite-form';
import { InvitationsList } from './invitations-list';
import { MemberRow } from './member-row';
import type { RoleOption } from './role-control';
import { asRoleKey, ROLE_KEY_ORDER, ROLE_PLAIN_LANGUAGE } from './roles';
import { useMembersMutations } from './use-members-mutations';
import { WorkspaceGrantsSection } from './workspace-grants-section';

/** Props for {@link MembersTab}. */
export interface MembersTabProps {
  /** The active organization id. */
  orgId: string;
}

/** The role keys that confer member-management ability in the product surface. */
const MANAGER_ROLE_KEYS = new Set(['owner', 'admin']);

/**
 * The Members & Access tab.
 *
 * @param props - The {@link MembersTabProps}.
 * @returns the rendered tab panel body.
 */
interface CreatedInviteLink {
  readonly email: string;
  readonly inviteUrl: string;
}

/** Banner displaying a newly created workspace invitation URL with copy feedback. */
interface InviteLinkBannerProps {
  readonly invite: CreatedInviteLink | null;
  readonly onDismiss: () => void;
}

function InviteLinkBanner({ invite, onDismiss }: InviteLinkBannerProps): JSX.Element | null {
  const [copiedUrl, setCopiedUrl] = useState<string | null>(null);
  if (!invite) return null;
  const copied = copiedUrl === invite.inviteUrl;

  return (
    <InlineBanner
      tone="info"
      title={`Invitation link ready for ${invite.email}`}
      icon={<LinkIcon aria-hidden="true" className="size-4" />}
      dismissLabel="Dismiss invitation link"
      onDismiss={() => {
        setCopiedUrl(null);
        onDismiss();
      }}
    >
      <div className="mt-2 flex flex-wrap items-center gap-2">
        <code className="bg-surface-container text-on-surface text-body-medium rounded-md px-2 py-1 break-all">
          {invite.inviteUrl}
        </code>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          onClick={() => {
            if ('clipboard' in navigator) {
              void navigator.clipboard.writeText(invite.inviteUrl).then(() => {
                setCopiedUrl(invite.inviteUrl);
              });
            }
          }}
        >
          {copied ? (
            <>
              <Check aria-hidden="true" className="mr-1.5 size-3.5" />
              Copied
            </>
          ) : (
            <>
              <Copy aria-hidden="true" className="mr-1.5 size-3.5" />
              Copy invite link
            </>
          )}
        </Button>
      </div>
    </InlineBanner>
  );
}

function useMemberRolesSummary(
  members: readonly MemberOut[],
  roles: readonly RoleOut[],
  userId: string | null,
) {
  const roleOptions = useMemo<readonly RoleOption[]>(() => {
    const byKey = new Map(roles.map((role) => [role.key, role]));
    const ordered: RoleOption[] = [];
    for (const key of ROLE_KEY_ORDER) {
      const role = byKey.get(key);
      if (role) ordered.push({ id: role.id, key: role.key });
    }
    for (const role of roles) {
      if (!asRoleKey(role.key)) ordered.push({ id: role.id, key: role.key });
    }
    return ordered;
  }, [roles]);

  const guestRoleId = useMemo(
    () => roles.find((role) => role.key === 'guest')?.id ?? null,
    [roles],
  );
  const memberRoleId = useMemo(
    () => roles.find((role) => role.key === 'member')?.id ?? null,
    [roles],
  );
  const roleLabel = useCallback(
    (roleId: string): string => {
      const role = roles.find((r) => r.id === roleId);
      const key = role ? asRoleKey(role.key) : null;
      return key ? ROLE_PLAIN_LANGUAGE[key].label : (role?.name ?? 'Member');
    },
    [roles],
  );
  const myActorId = useMemo(
    () => (userId ? (members.find((m) => m.userId === userId)?.actorId ?? null) : null),
    [members, userId],
  );
  const canManage = useMemo(() => {
    if (!myActorId) return false;
    const me = members.find((m) => m.actorId === myActorId);
    const myRole = me?.roleId ? roles.find((r) => r.id === me.roleId) : null;
    return myRole ? MANAGER_ROLE_KEYS.has(myRole.key) : false;
  }, [members, myActorId, roles]);

  return { roleOptions, guestRoleId, memberRoleId, roleLabel, myActorId, canManage };
}

/** The workspace members settings: the roster, its roles, and the invitations still pending. */
export function MembersTab({ orgId }: MembersTabProps): JSX.Element {
  const { data: authSession } = useSession();
  const userId = authSession?.user.id ?? null;

  const membersKey = queryKeys.members(orgId);
  const invitationsKey = queryKeys.invitations(orgId);

  const membersQ = useLiveApiQuery(
    apiQueryOptions(membersKey, () => fetchAllMembers(api, orgId), 'Could not load members.', {
      staleTime: STALE.static,
    }),
    15_000,
  );
  const rolesQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.roles(orgId),
      () => fetchAllRoles(api, orgId),
      'Could not load roles.',
      { staleTime: STALE.static },
    ),
  );
  const invitationsQ = useApiListQuery(
    apiQueryOptions(
      invitationsKey,
      () => fetchAllInvitations(api, orgId),
      'Could not load invitations.',
      { staleTime: STALE.static },
    ),
  );

  const members: readonly MemberOut[] = membersQ.data?.items ?? [];
  const roles: readonly RoleOut[] = rolesQ.data?.items ?? [];
  const invitations = invitationsQ.data?.items ?? [];
  const { roleOptions, guestRoleId, memberRoleId, roleLabel, myActorId, canManage } =
    useMemberRolesSummary(members, roles, userId);

  const {
    invite,
    changeRole,
    remove,
    revoke,
    inviting,
    savingRoleFor,
    removingFor,
    revokingFor,
    lastCreatedInvite,
    clearLastCreatedInvite,
  } = useMembersMutations(orgId, membersKey, invitationsKey);

  if (membersQ.isPending) {
    // placeholder: the workspace roster and role catalog — who is a member, what role each holds,
    // and whether the caller is permitted to change any of it. That last answer decides which
    // controls exist at all, so rendering the panel before it arrives would show the wrong one.
    return (
      <div className="flex flex-col gap-4">
        <Skeleton className="h-28 w-full rounded-xl" />
        <Skeleton className="h-64 w-full rounded-xl" />
      </div>
    );
  }

  if (membersQ.isError) {
    return <QueryLoadFailure title="Workspace members" query={membersQ} />;
  }

  const pendingInvitations = invitations;

  return (
    <div className="flex flex-col gap-6">
      {canManage ? (
        <InviteForm
          orgId={orgId}
          people={members.filter((person) => !person.userId && person.status === 'active')}
          roleOptions={roleOptions}
          defaultRoleId={memberRoleId}
          sending={inviting}
          onInvite={(payload) => {
            invite(payload);
          }}
        />
      ) : null}

      <InviteLinkBanner invite={lastCreatedInvite} onDismiss={clearLastCreatedInvite} />

      <SettingsGroup
        title={`Members (${members.length})`}
        discoverable={false}
        icon={<Users aria-hidden="true" className="size-4" />}
        body="rows"
      >
        {members.length === 0 ? (
          <EmptyState
            icon={Users}
            title="No members yet"
            body="Invite someone by email and they will appear here once they accept."
            frame="none"
          />
        ) : (
          <ul>
            {members.map((member) => {
              const isGuest = guestRoleId !== null && member.roleId === guestRoleId;
              return (
                <MemberRow
                  key={member.actorId}
                  actorId={member.actorId}
                  displayName={member.displayName}
                  avatarUrl={member.avatar}
                  roleId={member.roleId ?? null}
                  isSelf={member.actorId === myActorId}
                  isGuest={isGuest}
                  roleOptions={roleOptions}
                  canManage={canManage}
                  savingRole={savingRoleFor === member.actorId}
                  removing={removingFor === member.actorId}
                  onChangeRole={(roleId) => {
                    changeRole(member.actorId, roleId);
                  }}
                  onRemove={() => {
                    remove(member.actorId);
                  }}
                />
              );
            })}
          </ul>
        )}
      </SettingsGroup>

      <SettingsGroup capability={SETTINGS_NODES.workspacePendingInvites} body="rows">
        <InvitationsList
          invitations={pendingInvitations}
          roleLabel={roleLabel}
          canManage={canManage}
          revokingId={revokingFor}
          onRevoke={(id) => {
            revoke(id);
          }}
        />
      </SettingsGroup>

      <AddPersonCard
        orgId={orgId}
        canManage={canManage}
        roleOptions={roleOptions}
        defaultRoleId={memberRoleId}
      />

      <WorkspaceGrantsSection orgId={orgId} members={members} canManage={canManage} />
    </div>
  );
}
