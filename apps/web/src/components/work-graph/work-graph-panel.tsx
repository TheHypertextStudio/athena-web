'use client';

/** The floating panel beside the graph, below the bar. The graph stays in view and usable next to it. */
import { cn } from '@docket/ui/lib/utils';
import { Surface } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useEffect, useState } from 'react';

/** The panel's width, and the gap around it, in pixels. */
export const PANEL_WIDTH = 320;
const PANEL_GAP = 8;

/** How much of the graph's right edge an open panel covers. */
export const PANEL_COVERS = PANEL_WIDTH + PANEL_GAP;

/** Long enough for the panel to leave before its contents are removed. */
const LEAVE_MS = 200;

/** Props for {@link WorkGraphPanel}. */
export interface WorkGraphPanelProps {
  readonly label: string;
  /** What to show, or null to close the panel. */
  readonly children: ReactNode | null;
  readonly onClose: () => void;
  /** Rise from the bottom instead, where there is no room beside the graph. */
  readonly bottom?: boolean;
}

/** Slide a panel in from the right while it has something to show. */
export function WorkGraphPanel({
  label,
  children,
  onClose,
  bottom = false,
}: WorkGraphPanelProps): JSX.Element {
  const [shown, setShown] = useState<ReactNode | null>(children);
  const open = children !== null;
  // Keep the last contents while the panel leaves, so that it never slides away empty.
  if (open && shown !== children) setShown(children);
  useEffect(() => {
    if (open) return undefined;
    const timer = setTimeout(() => {
      setShown(null);
    }, LEAVE_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [open]);
  return (
    <Surface
      tone="floating"
      elevation="floating"
      shape="medium"
      role="complementary"
      aria-label={label}
      inert={!open}
      style={bottom ? undefined : { width: PANEL_WIDTH }}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onClose();
      }}
      className={cn(
        'absolute z-(--z-canvas-chrome) flex flex-col overflow-hidden',
        'transition-[translate,opacity] duration-200 motion-reduce:transition-none',
        bottom
          ? 'inset-x-0 bottom-0 max-h-[60%] rounded-b-none pb-[env(safe-area-inset-bottom)]'
          : 'top-15 right-2 max-h-[calc(100%-4.25rem)]',
        !open && 'pointer-events-none opacity-0',
        !open && (bottom ? 'translate-y-6' : 'translate-x-6'),
      )}
    >
      {open ? children : shown}
    </Surface>
  );
}
