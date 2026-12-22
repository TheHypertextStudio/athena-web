'use client';

/** One Library item in a panel, with a way to open it as a full page. */
import { Maximize, X } from '@docket/ui/icons';
import {
  Button,
  IconButton,
  Skeleton,
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from '@docket/ui/primitives';
import type { ElementType, JSX } from 'react';

import Link from '@/components/docket-link';
import { QueryLoadFailure } from '@/components/feedback';
import { useApiQuery } from '@/lib/query';

import { libraryItemTitle, ResourceDetails } from './resource-details';
import { libraryItemDef } from './resource-item-data';
import { resourcePageHref, type ResourceRef } from './resource-ref';

/** Props for {@link ResourcePanel}. */
export interface ResourcePanelProps {
  readonly resource: ResourceRef;
  /** The name to show until the item loads, when the caller already has it. */
  readonly title?: string | undefined;
  /** What the heading renders as; a sheet needs its own title element. */
  readonly Heading?: ElementType | undefined;
  readonly onClose: () => void;
}

/** The panel's header and details. The caller supplies the surface around it. */
export function ResourcePanel({
  resource,
  title,
  Heading = 'h2',
  onClose,
}: ResourcePanelProps): JSX.Element {
  const itemQ = useApiQuery(libraryItemDef(resource));
  const heading = itemQ.data ? libraryItemTitle(itemQ.data) : title;
  // placeholder: the item's facts, preview and the records that use it.
  return (
    <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto p-4">
      <div className="flex items-start gap-1">
        <Heading className="text-title-medium text-on-surface min-w-0 flex-1 self-center wrap-anywhere">
          {heading ?? (itemQ.error ? 'Item' : 'Loading')}
        </Heading>
        <Tooltip>
          <TooltipTrigger asChild>
            <Button asChild variant="ghost" iconOnly>
              <Link href={resourcePageHref(resource)} aria-label="Open full page">
                <Maximize aria-hidden className="size-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open full page</TooltipContent>
        </Tooltip>
        <IconButton label="Close" variant="ghost" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </IconButton>
      </div>
      {itemQ.data ? (
        <ResourceDetails item={itemQ.data} />
      ) : itemQ.error ? (
        <QueryLoadFailure size="panel" title="This item" query={itemQ} />
      ) : (
        <div className="flex flex-col gap-2" aria-hidden="true">
          <Skeleton className="h-5 w-2/3" />
          <Skeleton className="h-40 w-full" />
        </div>
      )}
    </div>
  );
}
