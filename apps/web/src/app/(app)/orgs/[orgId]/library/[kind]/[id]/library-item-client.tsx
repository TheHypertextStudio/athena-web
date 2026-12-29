'use client';

/** One Library item as a full page. The offline route table mounts this module on its own. */
import { EmptyState, useOwnPageScroll } from '@docket/ui/components';
import { ArrowLeft, Library } from '@docket/ui/icons';
import { Button, Skeleton, Tooltip, TooltipContent, TooltipTrigger } from '@docket/ui/primitives';
import type { JSX, MouseEvent } from 'react';

import Link from '@/components/docket-link';
import { QueryLoadFailure } from '@/components/feedback';
import { libraryItemDef } from '@/components/library/resource-item-data';
import { type ResourceRef, resourceFromRoute } from '@/components/library/resource-ref';
import { ResourceSurface } from '@/components/library/resource-surface';
import { ListPageLayout } from '@/components/views/page-layout';
import { useTypedRoute } from '@/lib/app-location';
import { useAppRouter } from '@/lib/interactions/navigation';
import { useApiQuery } from '@/lib/query';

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
      <EmptyState
        icon={Library}
        title="No such item"
        action={
          <Button asChild variant="secondary" size="sm">
            <Link href={`/orgs/${orgId}/library`}>Back to Library</Link>
          </Button>
        }
      />
    </ListPageLayout>
  );
}

interface LibraryBackButtonProps {
  readonly orgId: string;
}

function LibraryBackButton({ orgId }: LibraryBackButtonProps): JSX.Element {
  const router = useAppRouter();
  const handleClick = (event: MouseEvent<HTMLAnchorElement>): void => {
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) {
      return;
    }
    if (
      typeof window !== 'undefined' &&
      window.history.length > 1 &&
      document.referrer.startsWith(window.location.origin)
    ) {
      event.preventDefault();
      router.back();
    }
  };
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          iconOnly
          asChild
          aria-label="Back to Library"
          className="-ml-1.5"
        >
          <Link href={`/orgs/${orgId}/library`} onClick={handleClick}>
            <ArrowLeft aria-hidden className="size-4" />
          </Link>
        </Button>
      </TooltipTrigger>
      <TooltipContent>Back to Library</TooltipContent>
    </Tooltip>
  );
}

interface LibraryItemPageBodyProps {
  readonly resource: ResourceRef;
}

function LibraryItemPageBody({ resource }: LibraryItemPageBodyProps): JSX.Element {
  useOwnPageScroll();
  const itemQ = useApiQuery(libraryItemDef(resource));
  if (itemQ.data) {
    return (
      <div className="flex h-full min-h-0 flex-col">
        <ResourceSurface
          item={itemQ.data}
          Heading="h1"
          leadingNavigation={<LibraryBackButton orgId={resource.orgId} />}
        />
      </div>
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
