'use client';

/** One Library item in a panel, with expand/collapse and full-page controls. */
import { Maximize, Minimize, OpenInNew, X } from '@docket/ui/icons';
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
  /** Whether the panel currently fills the available width. */
  readonly expanded?: boolean | undefined;
  /** Toggle between side-panel width and full width when supported by the host surface. */
  readonly onToggleExpanded?: (() => void) | undefined;
  /** Optional responsive visibility classes for the expand/collapse button. */
  readonly expandClassName?: string | undefined;
  readonly onClose: () => void;
}

interface PanelExpandButtonProps {
  readonly expanded: boolean;
  readonly onToggle: () => void;
  readonly className?: string | undefined;
}

function PanelExpandButton({ expanded, onToggle, className }: PanelExpandButtonProps): JSX.Element {
  const label = expanded ? 'Collapse panel' : 'Expand panel';
  return (
    <IconButton
      label={label}
      variant="ghost"
      size="sm"
      aria-pressed={expanded}
      onClick={onToggle}
      {...(className ? { className } : {})}
    >
      {expanded ? (
        <Minimize aria-hidden className="size-4" />
      ) : (
        <Maximize aria-hidden className="size-4" />
      )}
    </IconButton>
  );
}

/** The panel's header and details. The caller supplies the surface around it. */
export function ResourcePanel({
  resource,
  title,
  Heading = 'h2',
  expanded = false,
  onToggleExpanded,
  expandClassName,
  onClose,
}: ResourcePanelProps): JSX.Element {
  const itemQ = useApiQuery(libraryItemDef(resource));
  const heading = itemQ.data ? libraryItemTitle(itemQ.data) : title;
  // placeholder: the item's facts, preview and the records that use it.
  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
      <div className="flex items-center gap-1">
        <Heading className="text-title-medium text-on-surface min-w-0 flex-1 wrap-anywhere">
          {heading ?? (itemQ.error ? 'Item' : 'Loading')}
        </Heading>
        {onToggleExpanded ? (
          <PanelExpandButton
            expanded={expanded}
            onToggle={onToggleExpanded}
            className={expandClassName}
          />
        ) : null}
        <Tooltip>
          <TooltipTrigger asChild>
            <Button asChild variant="ghost" size="sm" iconOnly>
              <Link href={resourcePageHref(resource)} aria-label="Open full page">
                <OpenInNew aria-hidden className="size-4" />
              </Link>
            </Button>
          </TooltipTrigger>
          <TooltipContent>Open full page</TooltipContent>
        </Tooltip>
        <IconButton label="Close" variant="ghost" size="sm" onClick={onClose}>
          <X aria-hidden className="size-4" />
        </IconButton>
      </div>
      <div className={expanded ? 'mx-auto w-full max-w-5xl sm:px-2' : 'w-full'}>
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
    </div>
  );
}
