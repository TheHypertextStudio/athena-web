'use client';

/**
 * The People slice's data layer — every read and write the roster and profile surfaces make.
 *
 * @remarks
 * People are `actor.kind = 'human'` rows. Docket tracks two kinds and this module is deliberately
 * blind to the difference: someone who signs in carries a `userId`, someone who does not carries
 * `null`, and nothing here filters, partitions, sorts or badges on that field. The server already
 * returns one name-ordered list (`GET /v1/orgs/:orgId/members`), so the surfaces render exactly
 * what they are given.
 *
 * The profile key nests under the roster key (`['org', orgId, 'members', actorId, 'profile']`) so
 * every existing member mutation — invite, role change, removal — already invalidates it by
 * prefix, and no call site has to know profiles are cached.
 *
 * @see {@link file://../../../../../docs/engineering/specs/people.md}
 */
import type { MemberOut } from '@docket/identity-access/member-contract';
import type { Health } from '@docket/work/capability-contract';
import type { Priority } from '@docket/work/task-contract';
import { useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { fetchAllMembers, fetchAllRoles } from '@/lib/org-collection-pages';
import { STALE, apiQueryOptions, queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** The kinds of contact detail a person can carry. */
export type PersonContactKind = 'email' | 'phone';

/** One email address or phone number recorded for a person. */
export interface PersonContact {
  readonly kind: PersonContactKind;
  readonly value: string;
  readonly label?: string | null;
}

/** Someone who shares an email address or phone number with another person. */
export interface PersonContactMatch {
  readonly actorId: string;
  readonly displayName: string;
  readonly hasAccount: boolean;
  readonly kind: PersonContactKind;
  readonly value: string;
}

/** A persisted contact record attached to a person profile. */
export interface PersonProfileContact extends PersonContact {
  readonly id: string;
}

/** Task summary shown on a person's profile. */
export interface PersonProfileTask {
  readonly id: string;
  readonly title: string;
  readonly state: string;
  readonly priority: Priority;
  readonly dueDate: string | null;
  readonly projectId: string | null;
}

/** Project summary shown on a person's profile. */
export interface PersonProfileProject {
  readonly id: string;
  readonly name: string;
  readonly status: 'planned' | 'active' | 'completed' | 'canceled';
  readonly health: Health | null;
}

/** Initiative summary shown on a person's profile. */
export interface PersonProfileInitiative {
  readonly id: string;
  readonly name: string;
  readonly status: 'proposed' | 'active' | 'completed' | 'canceled';
}

/** The profile payload `GET /v1/orgs/:orgId/members/:actorId/profile` returns. */
export interface PersonProfile {
  readonly actorId: string;
  readonly organizationId: string;
  readonly displayName: string;
  /** Their username: the verified handle of their ATProto account, when they have one. */
  readonly handle?: string | null | undefined;
  readonly avatar: string | null;
  readonly title: string | null;
  readonly affiliation: string | null;
  /** Empty when none are recorded or the viewer cannot see contact details. */
  readonly contacts: readonly PersonProfileContact[];
  readonly status: 'active' | 'suspended';
  readonly roleId: string | null;
  readonly roleName: string | null;
  readonly createdAt: string;
  readonly assignedTasks: readonly PersonProfileTask[];
  readonly ledProjects: readonly PersonProfileProject[];
  readonly ownedInitiatives: readonly PersonProfileInitiative[];
}

/** The cache key for one person's profile — a child of the workspace's roster key. */
export function personProfileKey(orgId: string, actorId: string): readonly string[] {
  return [...queryKeys.members(orgId), actorId, 'profile'];
}

/** Query definition for the workspace's people, in the server's name order. */
export function peopleQuery(orgId: string) {
  return apiQueryOptions(
    queryKeys.members(orgId),
    () => fetchAllMembers(api, orgId),
    'Could not load the people in this workspace.',
    { staleTime: STALE.static },
  );
}

/** Query definition for the workspace's roles (resolves each person's role to a name). */
export function rolesQuery(orgId: string) {
  return apiQueryOptions(
    queryKeys.roles(orgId),
    () => fetchAllRoles(api, orgId),
    'Could not load workspace roles.',
    { staleTime: STALE.static },
  );
}

/** Query definition for one person's profile. */
export function personProfileQuery(orgId: string, actorId: string) {
  return apiQueryOptions(
    personProfileKey(orgId, actorId),
    () => api.v1.orgs[':orgId'].members[':actorId'].profile.$get({ param: { orgId, actorId } }),
    'Could not load this person.',
    { staleTime: STALE.static },
  );
}

/**
 * Query definition for people who share an email address or phone number with this person.
 *
 * @remarks
 * Manager-only on the server. Suggestions only: confirming one goes through the consolidation
 * review, never straight to a merge.
 */
export function possibleDuplicatesQuery(orgId: string, actorId: string) {
  return apiQueryOptions(
    [...personProfileKey(orgId, actorId), 'possible-duplicates'],
    () =>
      api.v1.orgs[':orgId'].members[':actorId']['possible-duplicates'].$get({
        param: { orgId, actorId },
      }),
    'Could not check for duplicate people.',
    { staleTime: STALE.static },
  );
}

/**
 * Query definition for people whose email address matches `email`, used before inviting someone.
 *
 * @param orgId - The workspace.
 * @param email - The address being invited; callers pass only a plausible, settled address.
 */
export function contactMatchesQuery(orgId: string, email: string) {
  return apiQueryOptions(
    [...queryKeys.members(orgId), 'contact-matches', email.toLowerCase()],
    () =>
      api.v1.orgs[':orgId'].members['contact-matches'].$get({
        param: { orgId },
        query: { email },
      }),
    'Could not check for existing people.',
    { staleTime: STALE.static },
  );
}

/** What {@link useAddPerson} sends. */
export interface AddPersonInput {
  readonly displayName: string;
  readonly roleId?: string | null;
  readonly requestId?: string;
  readonly affiliation?: string;
  readonly contacts?: readonly PersonContact[];
}

/**
 * Add a person to the workspace who has no Docket account.
 *
 * @remarks
 * The counterpart to inviting someone by email: this records a volunteer, contractor or
 * collaborator the workspace tracks and assigns work to but who will never sign in. Both paths
 * produce the same `MemberOut`, which is why the roster needs no branch after either one.
 *
 * @returns the mutation handle; invalidates the roster on success.
 */
export function useAddPerson(orgId: string) {
  const client = useQueryClient();
  return useApiMutation({
    mutationFn: ({ displayName, roleId, requestId, affiliation, contacts }: AddPersonInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members.$post(
            {
              param: { orgId },
              json: {
                displayName,
                ...(roleId ? { roleId } : {}),
                ...(affiliation ? { affiliation } : {}),
                ...(contacts && contacts.length > 0 ? { contacts: [...contacts] } : {}),
              },
            },
            { headers: requestId ? { 'Idempotency-Key': requestId } : {} },
          ),
        'Could not add this person.',
      ),
    onSuccess: (person) => {
      client.setQueryData<{ items: MemberOut[] }>(queryKeys.members(orgId), (previous) => ({
        ...previous,
        items: [
          ...(previous?.items ?? []).filter((item) => item.actorId !== person.actorId),
          person,
        ].sort((a, b) => a.displayName.localeCompare(b.displayName)),
      }));
    },
    invalidateKeys: [queryKeys.members(orgId)],
  });
}

/** Rename a person (or re-point their avatar) in this workspace. */
export function useRenamePerson(orgId: string, actorId: string) {
  return useApiMutation({
    mutationFn: (displayName: string) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members[':actorId'].profile.$patch({
            param: { orgId, actorId },
            json: { displayName },
          }),
        'Could not save this name.',
      ),
    invalidateKeys: [queryKeys.members(orgId)],
  });
}

/** What {@link useUpdatePersonDetails} sends; omitted fields stay as they are. */
export interface PersonDetailsInput {
  readonly title?: string | null;
  readonly affiliation?: string | null;
  /** The complete set of contact details; an empty list clears them. */
  readonly contacts?: readonly PersonContact[];
}

/** Save a person's title, affiliation, and contact details in one request. */
export function useUpdatePersonDetails(orgId: string, actorId: string) {
  return useApiMutation({
    mutationFn: ({ title, affiliation, contacts }: PersonDetailsInput) =>
      unwrap(
        () =>
          api.v1.orgs[':orgId'].members[':actorId'].profile.$patch({
            param: { orgId, actorId },
            json: {
              ...(title !== undefined ? { title } : {}),
              ...(affiliation !== undefined ? { affiliation } : {}),
              ...(contacts !== undefined ? { contacts: [...contacts] } : {}),
            },
          }),
        'Could not save these details.',
      ),
    invalidateKeys: [queryKeys.members(orgId)],
  });
}
