/** The live read behind an open Library item. */
import type { InferResponseType } from 'hono/client';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys } from '@/lib/query';

import type { ResourceRef } from './resource-ref';

type LibraryRoutes = (typeof api.v1.orgs)[':orgId']['library'][':kind'][':id'];

/** One Library item with its use and, for a readable file, its opening text. */
export type LibraryItem = InferResponseType<LibraryRoutes['$get'], 200>;

/** The file half of an item's metadata. */
export type LibraryFileMetadata = Extract<LibraryItem['metadata'], { subjectType: unknown }>;

/** The query for one item, shared by the side panel and the full page. */
export function libraryItemDef(ref: ResourceRef) {
  return apiQueryOptions(
    queryKeys.libraryItem(ref.orgId, ref.kind, ref.id),
    () =>
      api.v1.orgs[':orgId'].library[':kind'][':id'].$get({
        param: { orgId: ref.orgId, kind: ref.kind, id: ref.id },
      }),
    'Could not open this item.',
  );
}
