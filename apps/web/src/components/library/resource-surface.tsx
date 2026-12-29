'use client';

/** Unified full-bleed viewer surface shared by Library full pages, side panels, and peek sheets. */
import { Separator, Surface } from '@docket/ui/primitives';
import { type ElementType, type JSX, type ReactNode, useMemo, useState } from 'react';

import {
  libraryItemTitle,
  ResourceActions,
  ResourceFacts,
  ResourceUsedInInline,
} from './resource-details';
import { libraryItemIcon } from './resource-icon';
import type { LibraryItem } from './resource-item-data';
import { ResourcePreview } from './resource-preview';
import { ViewerHostContext, type ViewerHostState } from './viewers/viewer-host-context';

/** Props for {@link ResourceSurface}. */
export interface ResourceSurfaceProps {
  /** Loaded Library resource to render inside the unified surface. */
  readonly item: LibraryItem;
  /** Heading element used for the title (for example `h1` on a full page or `SheetTitle`). */
  readonly Heading?: ElementType | undefined;
  /** Optional leading navigation affordance (such as a Back icon button) placed before the icon and title. */
  readonly leadingNavigation?: ReactNode;
  /** Optional host controls placed after `Open`/`Download` (expand, open full page, close). */
  readonly headerControls?: ReactNode;
}

/**
 * Render one Library resource as a full-bleed viewport with a single top bar and bottom status strip.
 *
 * @remarks
 * Provides {@link ViewerHostContext} with `bleed: true` and a header `toolbarSlot` so every viewer
 * drops its own card frame, avoids nested corner radii, and portals its controls into the one bar.
 */
export function ResourceSurface({
  item,
  Heading = 'h2',
  leadingNavigation,
  headerControls,
}: ResourceSurfaceProps): JSX.Element {
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const hostValue = useMemo<ViewerHostState>(
    () => ({ bleed: true, toolbarSlot, actionsSlot }),
    [actionsSlot, toolbarSlot],
  );
  const title = libraryItemTitle(item);
  const TitleIcon = libraryItemIcon(item);

  return (
    <Surface
      tone="page"
      shape="none"
      className="@container flex h-full min-h-0 flex-1 flex-col overflow-hidden"
    >
      <header className="flex shrink-0 flex-wrap items-center gap-x-2 px-3 @2xl:px-4">
        <div className="order-1 flex min-h-11 min-w-0 flex-1 items-center gap-1.5">
          {leadingNavigation}
          <TitleIcon aria-hidden className="text-on-surface-variant size-4 shrink-0" />
          <Heading className="text-title-medium text-on-surface min-w-0 truncate" title={title}>
            {title}
          </Heading>
        </div>
        <div
          ref={setToolbarSlot}
          className="order-3 flex w-full items-center justify-between gap-2 pb-2 empty:hidden @2xl:order-2 @2xl:w-auto @2xl:pb-0"
        />
        <div className="order-2 flex min-h-11 shrink-0 items-center gap-0.5 @2xl:order-3">
          <div ref={setActionsSlot} className="flex items-center gap-0.5 empty:hidden" />
          <ResourceActions item={item} compact />
          {headerControls}
        </div>
      </header>
      <Separator />
      {item.description ? (
        <>
          <p className="text-on-surface-variant text-body-small shrink-0 px-3 py-1.5 @2xl:px-4">
            {item.description}
          </p>
          <Separator />
        </>
      ) : null}
      <ViewerHostContext.Provider value={hostValue}>
        <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">
          <ResourcePreview item={item} title={title} />
        </div>
      </ViewerHostContext.Provider>
      <Separator />
      <footer className="text-on-surface-variant text-label-medium flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-1 px-3 py-1.5 @2xl:px-4">
        <ResourceFacts item={item} />
        <ResourceUsedInInline item={item} />
      </footer>
    </Surface>
  );
}
