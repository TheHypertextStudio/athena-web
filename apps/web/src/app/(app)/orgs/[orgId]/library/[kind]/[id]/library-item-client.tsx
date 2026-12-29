'use client';

/** One Library item as a full page. The offline route table mounts this module on its own. */
import { Library } from '@docket/ui/icons';
import { EmptyState } from '@docket/ui/components';
import { Skeleton } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import {
  libraryItemTitle,
  ResourceActions,
  ResourceDetails,
  ResourceFacts,
} from '@/components/library/resource-details';
import { libraryItemDef } from '@/components/library/resource-item-data';
import { type ResourceRef, resourceFromRoute } from '@/components/library/resource-ref';
import { ListPageLayout, PageContainer } from '@/components/views/page-layout';
import { useTypedRoute } from '@/lib/app-location';
import { useApiQuery } from '@/lib/query';

interface LibraryItemPageBodyProps {
  readonly resource: ResourceRef;
}

function LibraryItemPageBody({ resource }: LibraryItemPageBodyProps): JSX.Element {
  const itemQ = useApiQuery(libraryItemDef(resource));
  // placeholder: the item's name, facts, preview and the records that use it.
  if (itemQ.data)
    return (
      <PageContainer className="gap-3 @2xl:gap-4 @2xl:p-5 @4xl:p-6">
        <header className="flex flex-wrap items-start justify-between gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 flex-col gap-0.5">
            <h1 className="text-title-large text-on-surface wrap-anywhere">
              {libraryItemTitle(itemQ.data)}
            </h1>
            <ResourceFacts item={itemQ.data} />
          </div>
          <div className="shrink-0">
            <ResourceActions item={itemQ.data} />
          </div>
        </header>
        <ResourceDetails item={itemQ.data} actionsPlacement="external" hideFacts />
      </PageContainer>
    );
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
