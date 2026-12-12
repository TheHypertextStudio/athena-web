'use client';

/**
 * `projects` — participating members panel on Project detail.
 */
import { ActorAvatar, ActorPicker, type PickerOption } from '@docket/ui/components';
import { Users, X } from '@docket/ui/icons';
import { Button, DecorativeIcon, Skeleton } from '@docket/ui/primitives';
import { useMemo, useState, type JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { memberActorOptions } from '@/components/pickers/options';
import { api } from '@/lib/api';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';
import { orgMembersDef } from '@/lib/use-org-membership';

/** Props for {@link ProjectMembersPanel}. */
export interface ProjectMembersPanelProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Project whose participating members are managed. */
  readonly projectId: string;
  /** Whether the viewer can add or remove participating members. */
  readonly canEdit: boolean;
}

interface ProjectMemberItem {
  readonly actorId: string;
  readonly displayName: string;
  readonly avatar: string | null;
}

interface MemberRowProps {
  readonly member: ProjectMemberItem;
  readonly canEdit: boolean;
  readonly pending: boolean;
  readonly onRemove: (actorId: string) => void;
}

function MemberRow({ member, canEdit, pending, onRemove }: MemberRowProps): JSX.Element {
  return (
    <li className="bg-surface-container-low flex items-center justify-between gap-2 rounded-xl px-3 py-2">
      <div className="flex min-w-0 items-center gap-2">
        <ActorAvatar kind="human" name={member.displayName} avatarUrl={member.avatar} size={24} />
        <span className="text-on-surface text-body-medium truncate">{member.displayName}</span>
      </div>
      {canEdit ? (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          disabled={pending}
          aria-label={`Remove ${member.displayName} from project`}
          onClick={() => {
            onRemove(member.actorId);
          }}
        >
          <X className="size-4" aria-hidden="true" />
        </Button>
      ) : null}
    </li>
  );
}

function useProjectMembersModel(
  orgId: string,
  projectId: string,
  pickerOpen: boolean,
  canEdit: boolean,
) {
  const projectMembersQ = useApiQuery(
    apiQueryOptions(
      queryKeys.projectMembers(orgId, projectId),
      () =>
        api.v1.orgs[':orgId'].projects[':projectId'].members.$get({
          param: { orgId, projectId },
        }),
      'Could not load project members.',
      { staleTime: STALE.standard },
    ),
  );
  const orgMembersQ = useApiQuery({ ...orgMembersDef(orgId), enabled: canEdit && pickerOpen });
  const addMember = useApiMutation({
    mutationFn: (actorId: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].projects[':projectId'].members[':actorId'].$put({
            param: { orgId, projectId, actorId },
          }),
        'Could not add member to project.',
      ),
    invalidateKeys: [queryKeys.projectMembers(orgId, projectId)],
    failureTitle: 'Could not add member to project.',
  });
  const removeMember = useApiMutation({
    mutationFn: (actorId: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].projects[':projectId'].members[':actorId'].$delete({
            param: { orgId, projectId, actorId },
          }),
        'Could not remove member from project.',
      ),
    invalidateKeys: [queryKeys.projectMembers(orgId, projectId)],
    failureTitle: 'Could not remove member from project.',
  });

  const members: readonly ProjectMemberItem[] = projectMembersQ.data?.items ?? [];
  const candidateOptions = useMemo<readonly PickerOption[]>(() => {
    const existingIds = new Set(members.map((member) => member.actorId));
    return memberActorOptions(orgMembersQ.data?.items ?? []).filter(
      (option) => !existingIds.has(option.value),
    );
  }, [members, orgMembersQ.data?.items]);

  return {
    projectMembersQ,
    members,
    candidateOptions,
    pickerLoading: pickerOpen && orgMembersQ.isPending,
    mutationPending: addMember.isPending || removeMember.isPending,
    add: (actorId: string) => {
      addMember.mutate(actorId);
    },
    remove: (actorId: string) => {
      removeMember.mutate(actorId);
    },
  };
}

/** Manage participating human members on a Project. */
export function ProjectMembersPanel({
  orgId,
  projectId,
  canEdit,
}: ProjectMembersPanelProps): JSX.Element {
  const [pickerOpen, setPickerOpen] = useState(false);
  const model = useProjectMembersModel(orgId, projectId, pickerOpen, canEdit);

  return (
    <section aria-label="Project members" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <DecorativeIcon icon={Users} />
          <h2 className="text-on-surface text-title-small">Members</h2>
        </div>
        {canEdit ? (
          <ActorPicker
            options={model.candidateOptions}
            value={null}
            onChange={(actorId) => {
              if (actorId !== null) model.add(actorId);
            }}
            placeholder="Add member"
            searchPlaceholder="Search people…"
            ariaLabel="Add project member"
            disabled={model.mutationPending}
            loading={model.pickerLoading}
            onOpenChange={setPickerOpen}
            triggerVariant="secondary"
            triggerClassName="shrink-0"
          />
        ) : null}
      </div>

      {model.projectMembersQ.isPending ? (
        <div className="flex flex-col gap-2" aria-busy="true">
          {/* placeholder: participating project members roster loaded from the project members endpoint. */}
          <Skeleton className="h-11 w-full rounded-xl" />
          <Skeleton className="h-11 w-full rounded-xl" />
        </div>
      ) : model.projectMembersQ.isError ? (
        <QueryLoadFailure size="panel" title="Project members" query={model.projectMembersQ} />
      ) : model.members.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">No participating members yet.</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {model.members.map((member) => (
            <MemberRow
              key={member.actorId}
              member={member}
              canEdit={canEdit}
              pending={model.mutationPending}
              onRemove={model.remove}
            />
          ))}
        </ul>
      )}
    </section>
  );
}
