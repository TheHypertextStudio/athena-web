'use client';

import { ActorAvatar, type PickerOption } from '@docket/ui/components';
import { useMemo } from 'react';

import type { ResolveActor } from '@/components/entity-detail/updates-panel';
import { memberActorOptions } from '@/components/pickers/options';
import { api } from '@/lib/api';
import { fetchAllTeams } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, STALE, useApiListQuery } from '@/lib/query';

interface NamedActor {
  readonly actorId: string;
  readonly displayName: string;
  readonly avatar?: string | null | undefined;
}

interface UpdateAuthor extends NamedActor {
  readonly kind: 'human' | 'agent' | 'team';
}

/** Team picker options and loading state for a Program's steward team chip. */
export function useProgramTeamOptions(orgId: string): {
  readonly options: readonly PickerOption[];
  readonly loading: boolean;
} {
  const teamsQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.teams(orgId),
      () => fetchAllTeams(api, orgId),
      'Could not load teams.',
      { staleTime: STALE.static },
    ),
  );
  const items = teamsQ.data?.items;
  const options = useMemo<readonly PickerOption[]>(
    () => (items ?? []).map((team) => ({ value: team.id, label: team.name })),
    [items],
  );
  return { options, loading: teamsQ.isPending };
}

/** Build owner picker options, ensuring the current owner appears even before the roster loads. */
export function useProgramMemberOptions(
  members: Parameters<typeof memberActorOptions>[0],
  owner: NamedActor | null | undefined,
): readonly PickerOption[] {
  return useMemo<readonly PickerOption[]>(() => {
    const options = memberActorOptions(members);
    if (!owner || options.some((option) => option.value === owner.actorId)) return options;
    return [
      {
        value: owner.actorId,
        label: owner.displayName,
        icon: (
          <ActorAvatar
            kind="human"
            name={owner.displayName}
            avatarUrl={owner.avatar ?? null}
            size={20}
          />
        ),
      },
      ...options,
    ];
  }, [members, owner]);
}

/** Name the actors behind updates, preferring update authors, then the owner, then members. */
export function useProgramActorResolver(
  authors: readonly UpdateAuthor[] | undefined,
  owner: NamedActor | null | undefined,
  members: readonly NamedActor[],
): ResolveActor {
  return useMemo<ResolveActor>(() => {
    const byId = new Map<string, { name: string; kind: 'human' | 'agent' | 'team' }>();
    for (const author of authors ?? []) {
      byId.set(author.actorId, { name: author.displayName, kind: author.kind });
    }
    if (owner) byId.set(owner.actorId, { name: owner.displayName, kind: 'human' });
    for (const member of members)
      byId.set(member.actorId, { name: member.displayName, kind: 'human' });
    return (actorId) =>
      actorId
        ? (byId.get(actorId) ?? { name: 'System', kind: 'human' })
        : { name: 'System', kind: 'human' };
  }, [authors, owner, members]);
}
