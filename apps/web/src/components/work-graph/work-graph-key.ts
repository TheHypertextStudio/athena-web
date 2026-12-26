/** The work graph's cache key, apart from the client so that the server can warm the same entry. */
import { queryKeys } from '@/lib/query-keys';

/** The cache key segment for the graph with or without closed Tasks. */
export function workGraphKey(orgId: string, closed: boolean) {
  return queryKeys.taskGraph(orgId, closed ? 'work:closed' : 'work');
}
