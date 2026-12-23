'use client';

/** Start durable, owner-bound Athena work on an existing task, project, or initiative. */
import type { AthenaAssignmentEntityType } from '@docket/athena/athena-contract';
import { OrganizationId } from '@docket/identity-access/ids';
import { WorkEntityId } from '@docket/work/ids';

import { api } from '@/lib/api';
import { queryKeys, unwrap, useApiMutation } from '@/lib/query';

/** The existing work an assignment is about. */
export interface AthenaAssignmentTarget {
  readonly organizationId: string;
  readonly entityType: AthenaAssignmentEntityType;
  readonly entityId: string;
  /** The work's name, when the page has loaded it. */
  readonly title?: string | undefined;
}

/**
 * Submit one personal assignment through Docket's authenticated API.
 *
 * @param target - The existing work Athena should act on.
 * @returns Mutation state and an action that accepts the owner's objective.
 */
export function useAthenaAssignment({
  organizationId,
  entityType,
  entityId,
}: AthenaAssignmentTarget) {
  return useApiMutation({
    mutationFn: (objective: string) =>
      unwrap(
        () =>
          api.v1.me.athena.assignments.$post({
            json: {
              organizationId: OrganizationId.parse(organizationId),
              entityType,
              entityId: WorkEntityId.parse(entityId),
              objective,
            },
          }),
        'Could not start Athena on this work.',
      ),
    invalidateKeys: [queryKeys.athena(), queryKeys.notifications()],
    failure: 'silent',
  });
}
