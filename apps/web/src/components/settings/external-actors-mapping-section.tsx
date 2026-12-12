'use client';

import type { ExternalActorOut } from '@docket/connections/integration-contract';
import { ActorId } from '@docket/identity-access/ids';
import type { MemberOut } from '@docket/identity-access/member-contract';
import { Select, Skeleton } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { api } from '@/lib/api';
import { fetchAllExternalActors, fetchAllMembers } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, unwrap, useApiListQuery, useApiMutation } from '@/lib/query';

/** Props for {@link ExternalActorsMappingSection}. */
export interface ExternalActorsMappingSectionProps {
  /** Active workspace identifier. */
  readonly orgId: string;
  /** Integration whose provider accounts are mapped to workspace members. */
  readonly integrationId: string;
}

interface ExternalActorRowProps {
  readonly externalActor: ExternalActorOut;
  readonly members: readonly MemberOut[];
  readonly saving: boolean;
  readonly onChangeActor: (actorId: string | null) => void;
}

function ExternalActorRow({
  externalActor,
  members,
  saving,
  onChangeActor,
}: ExternalActorRowProps): JSX.Element {
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 py-2">
      <div className="min-w-0">
        <p className="text-on-surface text-body-medium truncate">{externalActor.displayName}</p>
        <p className="text-on-surface-variant text-body-medium truncate">
          {externalActor.email ?? externalActor.externalId}
          {externalActor.matchedBy ? ` · matched via ${externalActor.matchedBy}` : ' · unmatched'}
        </p>
      </div>
      <Select
        aria-label={`Map ${externalActor.displayName}`}
        value={externalActor.actorId ?? ''}
        disabled={saving}
        onChange={(e) => {
          onChangeActor(e.target.value || null);
        }}
      >
        <option value="">Unmatched</option>
        {members.map((member) => (
          <option key={member.actorId} value={member.actorId}>
            {member.displayName}
          </option>
        ))}
      </Select>
    </li>
  );
}

interface ExternalActorPatchInput {
  readonly externalActorId: string;
  readonly actorId: string | null;
}

/** Map synced external accounts to Docket workspace members. */
export function ExternalActorsMappingSection({
  orgId,
  integrationId,
}: ExternalActorsMappingSectionProps): JSX.Element {
  const key = queryKeys.externalActors(orgId, integrationId);
  const externalQ = useApiListQuery(
    apiQueryOptions(
      key,
      () => fetchAllExternalActors(api, orgId, integrationId),
      'Could not load external accounts.',
    ),
  );
  const membersQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.members(orgId),
      () => fetchAllMembers(api, orgId),
      'Could not load workspace members.',
    ),
  );

  const patchMapping = useApiMutation({
    mutationFn: (payload: ExternalActorPatchInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].integrations[':id']['external-actors'][':externalActorId'].$patch({
            param: { orgId, id: integrationId, externalActorId: payload.externalActorId },
            json: { actorId: payload.actorId ? ActorId.parse(payload.actorId) : null },
          }),
        'Could not update account mapping.',
      ),
    invalidateKeys: [key],
    failureTitle: 'Could not update account mapping.',
  });

  const members = membersQ.data?.items ?? [];

  return (
    <div className="flex flex-col gap-2 pt-3">
      <p className="text-on-surface text-label-large">People mapping</p>
      {externalQ.isPending ? (
        /* placeholder: synced provider user accounts and their matched workspace member selectors. */
        <Skeleton className="h-14 w-full rounded-md" />
      ) : externalQ.isError ? (
        <QueryLoadFailure title="People mapping" query={externalQ} />
      ) : externalQ.data.items.length === 0 ? (
        <p className="text-on-surface-variant text-body-medium">No external accounts synced yet.</p>
      ) : (
        <ul className="flex flex-col">
          {externalQ.data.items.map((item) => (
            <ExternalActorRow
              key={item.id}
              externalActor={item}
              members={members}
              saving={patchMapping.isPending}
              onChangeActor={(actorId) => {
                patchMapping.mutate({ externalActorId: item.id, actorId });
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
