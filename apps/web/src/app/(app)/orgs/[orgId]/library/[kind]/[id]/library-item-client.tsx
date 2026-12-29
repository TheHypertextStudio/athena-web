'use client';

/** One Library item as a full page. The offline route table mounts this module on its own. */
import { EmptyState, useOwnPageScroll } from '@docket/ui/components';
import { Library } from '@docket/ui/icons';
import { Skeleton } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { libraryItemDef } from '@/components/library/resource-item-data';
import { type ResourceRef, resourceFromRoute } from '@/components/library/resource-ref';
import { ResourceSurface } from '@/components/library/resource-surface';
import { ListPageLayout } from '@/components/views/page-layout';
import { useTypedRoute } from '@/lib/app-location';
import { useApiQuery } from '@/lib/query';

interface LibraryItemPageBodyProps {
  readonly resource: ResourceRef;
}

function LibraryItemPageBody({ resource }: LibraryItemPageBodyProps): JSX.Element {
  useOwnPageScroll();
  const itemQ = useApiQuery(libraryItemDef(resource));
  if (itemQ.data) {
    return (
      <main className="flex h-full min-h-0 flex-col">
        <ResourceSurface item={itemQ.data} Heading="h1" />
      </main>
    );
  }
  return (
    <ListPageLayout title="Library">
      {itemQ.error ? (
        <QueryLoadFailure title="This item" query={itemQ} />
      ) : (
        <div className="flex flex-col gap-3" aria-hidden="true">
          <Skeleton className="h-5 w-64" />
          <Skeleton className="h-96 w-full" />
        </div>
      )}
    </ListPageLayout>
  );
}

/** Render the item named by the route. */
export default function LibraryItemRouteClient(): JSX.Element {
  const {
    params: { orgId, kind, id },
  } = useTypedRoute('/orgs/[orgId]/library/[kind]/[id]');
  const resource = resourceFromRoute(orgId, kind, id);
  return resource ? (
    <LibraryItemPageBody resource={resource} />
  ) : (
    <ListPageLayout title="Library">
      <EmptyState icon={Library} title="No such item" />
    </ListPageLayout>
  );
}
