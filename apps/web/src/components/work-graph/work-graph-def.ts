/** The one read behind every work graph. */
import { api } from '@/lib/api';
import { apiQueryOptions, STALE } from '@/lib/query-core';

import { workGraphKey } from './work-graph-key';

/**
 * Define the read of a workspace's graph.
 *
 * @param orgId - The workspace.
 * @param closed - Whether to include completed and canceled Tasks.
 */
export function workGraphDef(orgId: string, closed: boolean) {
  return apiQueryOptions(
    workGraphKey(orgId, closed),
    () =>
      api.v1.orgs[':orgId']['work-graph'].$get({
        param: { orgId },
        query: closed ? { closed: 'true' } : {},
      }),
    'Could not load the work graph.',
    { staleTime: STALE.volatile },
  );
}
