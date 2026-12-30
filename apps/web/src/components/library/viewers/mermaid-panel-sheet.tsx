'use client';

/** Pop-out panel/fullscreen sheet hosting the shared {@link MermaidViewer} in bleed mode. */
import { Blueprint, Maximize, Minimize, X } from '@docket/ui/icons';
import { Button, Separator, Sheet, SheetContent, SheetTitle, Surface } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useEffect, useMemo, useState } from 'react';

import { ViewerHostContext, type ViewerHostState } from './viewer-host-context';

/** Props for {@link MermaidPanelSheet}. */
export interface MermaidPanelSheetProps {
  /** Whether the pop-out diagram panel is currently open. */
  readonly open: boolean;
  /** Heading title shown in the sheet header bar. */
  readonly title: string;
  /** Updates the controlled open state of the sheet. */
  readonly onOpenChange: (open: boolean) => void;
  /** Viewer node rendered inside the bleed host context. */
  readonly children: ReactNode;
}

/**
 * Present any viewer inside a right-hand panel that expands to fullscreen on desktop and fills
 * phone viewports cleanly.
 */
export function MermaidPanelSheet({
  open,
  title,
  onOpenChange,
  children,
}: MermaidPanelSheetProps): JSX.Element {
  const [fullscreen, setFullscreen] = useState(false);
  const [toolbarSlot, setToolbarSlot] = useState<HTMLDivElement | null>(null);
  const [actionsSlot, setActionsSlot] = useState<HTMLDivElement | null>(null);
  const hostValue = useMemo<ViewerHostState>(
    () => ({ bleed: true, toolbarSlot, actionsSlot }),
    [actionsSlot, toolbarSlot],
  );

  useEffect(() => {
    if (!open) setFullscreen(false);
  }, [open]);

  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent
        side="right"
        size="wide"
        presentation={fullscreen ? 'fullscreen' : 'responsive-fullscreen'}
        aria-describedby={undefined}
      >
        <Surface
          tone="page"
          shape="none"
          className="@container flex h-full min-h-0 flex-1 flex-col overflow-hidden"
        >
          <SheetHeader
            title={title}
            fullscreen={fullscreen}
            setToolbarSlot={setToolbarSlot}
            setActionsSlot={setActionsSlot}
            onToggleFullscreen={() => {
              setFullscreen((current) => !current);
            }}
            onClose={() => {
              onOpenChange(false);
            }}
          />
          <Separator />
          <ViewerHostContext.Provider value={hostValue}>
            <div className="flex min-h-0 min-w-0 flex-1 flex-col overflow-hidden">{children}</div>
          </ViewerHostContext.Provider>
        </Surface>
      </SheetContent>
    </Sheet>
  );
}

interface SheetHeaderProps {
  readonly title: string;
  readonly fullscreen: boolean;
  readonly setToolbarSlot: (node: HTMLDivElement | null) => void;
  readonly setActionsSlot: (node: HTMLDivElement | null) => void;
  readonly onToggleFullscreen: () => void;
  readonly onClose: () => void;
}

function SheetHeader({
  title,
  fullscreen,
  setToolbarSlot,
  setActionsSlot,
  onToggleFullscreen,
  onClose,
}: SheetHeaderProps): JSX.Element {
  return (
    <header className="flex shrink-0 flex-wrap items-center gap-x-2 px-3 @2xl:px-4">
      <div className="order-1 flex min-h-11 min-w-0 flex-1 items-center gap-1.5">
        <Blueprint aria-hidden className="text-on-surface-variant size-4 shrink-0" />
        <SheetTitle className="text-title-medium text-on-surface min-w-0 truncate">
          {title}
        </SheetTitle>
      </div>
      <div
        ref={setToolbarSlot}
        className="order-3 flex w-full items-center justify-between gap-2 pb-2 empty:hidden @2xl:order-2 @2xl:w-auto @2xl:pb-0"
      />
      <div className="order-2 flex min-h-11 shrink-0 items-center gap-0.5 @2xl:order-3">
        <div ref={setActionsSlot} className="flex items-center gap-0.5 empty:hidden" />
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label={fullscreen ? 'Collapse panel' : 'Expand panel'}
          aria-pressed={fullscreen}
          className="hidden sm:inline-flex"
          onClick={onToggleFullscreen}
        >
          {fullscreen ? (
            <Minimize aria-hidden className="size-4" />
          ) : (
            <Maximize aria-hidden className="size-4" />
          )}
        </Button>
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Close"
          onClick={onClose}
        >
          <X aria-hidden className="size-4" />
        </Button>
      </div>
    </header>
  );
}
