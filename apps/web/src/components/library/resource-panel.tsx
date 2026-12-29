'use client';

/** One Library item in a panel, with expand/collapse and full-page controls. */
import { ArrowLeft, ArrowRight, Maximize, Minimize, X } from '@docket/ui/icons';
import { cn } from '@docket/ui';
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

import { libraryItemDef } from './resource-item-data';
import { resourcePageHref, type ResourceRef } from './resource-ref';
import { ResourceSurface } from './resource-surface';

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
  /** Accessible label for an optional leading back button that invokes `onClose`. */
  readonly backLabel?: string | undefined;
  /** Optional responsive visibility classes for the leading back button. */
  readonly backClassName?: string | undefined;
  /** Optional responsive visibility classes for the trailing close button. */
  readonly closeClassName?: string | undefined;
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

/** The panel's header and full-bleed surface. The caller supplies the container around it. */
export function ResourcePanel({
  resource,
  title,
  Heading = 'h2',
  expanded = false,
  onToggleExpanded,
  expandClassName,
  backLabel,
  backClassName,
  closeClassName,
  onClose,
}: ResourcePanelProps): JSX.Element {
  const itemQ = useApiQuery(libraryItemDef(resource));
  const backButton = backLabel ? (
    <PanelBackButton label={backLabel} className={backClassName} onClick={onClose} />
  ) : undefined;
  const panelControls = (
    <PanelControls
      resource={resource}
      expanded={expanded}
      onToggleExpanded={onToggleExpanded}
      expandClassName={expandClassName}
      closeClassName={closeClassName}
      onClose={onClose}
    />
  );

  if (itemQ.data) {
    return (
      <ResourceSurface
        item={itemQ.data}
        Heading={Heading}
        leadingNavigation={backButton}
        headerControls={panelControls}
      />
    );
  }

  return (
    <div className="@container flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto p-3">
      <div className="flex items-center gap-1">
        {backButton}
        <Heading className="text-title-medium text-on-surface min-w-0 flex-1 truncate">
          {title ?? (itemQ.error ? 'Item' : 'Loading')}
        </Heading>
        {panelControls}
      </div>
      {itemQ.error ? (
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

interface PanelBackButtonProps {
  readonly label: string;
  readonly className?: string | undefined;
  readonly onClick: () => void;
}

function PanelBackButton({ label, className, onClick }: PanelBackButtonProps): JSX.Element {
  return (
    <IconButton
      label={label}
      variant="ghost"
      size="sm"
      onClick={onClick}
      className={cn('-ml-1.5', className)}
    >
      <ArrowLeft aria-hidden className="size-4" />
    </IconButton>
  );
}

interface PanelControlsProps {
  readonly resource: ResourceRef;
  readonly expanded: boolean;
  readonly onToggleExpanded?: (() => void) | undefined;
  readonly expandClassName?: string | undefined;
  readonly closeClassName?: string | undefined;
  readonly onClose: () => void;
}

function PanelControls({
  resource,
  expanded,
  onToggleExpanded,
  expandClassName,
  closeClassName,
  onClose,
}: PanelControlsProps): JSX.Element {
  return (
    <>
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
              <ArrowRight aria-hidden className="size-4" />
            </Link>
          </Button>
        </TooltipTrigger>
        <TooltipContent>Open full page</TooltipContent>
      </Tooltip>
      <IconButton
        label="Close"
        variant="ghost"
        size="sm"
        onClick={onClose}
        {...(closeClassName ? { className: closeClassName } : {})}
      >
        <X aria-hidden className="size-4" />
      </IconButton>
    </>
  );
}
