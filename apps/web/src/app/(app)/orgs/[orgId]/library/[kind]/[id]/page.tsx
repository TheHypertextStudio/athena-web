/** One Library item as a full page — server entry, prefetching what the client reads. */
import { HydrationBoundary } from '@tanstack/react-query';
import type { JSX } from 'react';

import { resourceFromRoute } from '@/components/library/resource-ref';
import { apiQueryOptions } from '@/lib/query-core';
import { queryKeys } from '@/lib/query-keys';
import { dehydrate, getServerApi, getServerQueryClient } from '@/lib/query-server';

import LibraryItemRouteClient from './library-item-client';

interface LibraryItemRouteParams {
  orgId: string;
  kind: string;
  id: string;
}

/** Props for {@link LibraryItemPage}. */
interface LibraryItemPageProps {
  readonly params: Promise<LibraryItemRouteParams>;
}

/** The full page for one link or file. A failed prefetch leaves the client to load it. */
export default async function LibraryItemPage({
  params,
}: LibraryItemPageProps): Promise<JSX.Element> {
  const { orgId, kind, id } = await params;
  const ref = resourceFromRoute(orgId, kind, id);
  const queryClient = getServerQueryClient();
  if (ref) {
    const api = await getServerApi();
    await queryClient.prefetchQuery(
      apiQueryOptions(
        queryKeys.libraryItem(ref.orgId, ref.kind, ref.id),
        () =>
          api.v1.orgs[':orgId'].library[':kind'][':id'].$get({
            param: { orgId: ref.orgId, kind: ref.kind, id: ref.id },
          }),
        'Could not open this item.',
      ),
    );
  }
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      <LibraryItemRouteClient />
    </HydrationBoundary>
  );
}
