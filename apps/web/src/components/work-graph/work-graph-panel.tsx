'use client';

/** The floating panel beside the graph, below the bar. The graph stays in view and usable next to it. */
import { cn } from '@docket/ui/lib/utils';
import { Surface } from '@docket/ui/primitives';
import {
  createContext,
  type JSX,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';

/** The panel's width, and the gap around it, in pixels. */
export const PANEL_WIDTH = 320;
const PANEL_GAP = 8;

/** How much of the graph's right edge an open panel covers. */
export const PANEL_COVERS = PANEL_WIDTH + PANEL_GAP;

/** Long enough for the panel to leave before its contents are removed. */
const LEAVE_MS = 200;

/** How far the handle must be dragged, in pixels, before the sheet moves. */
const DRAG_PX = 32;

const SheetShrinkContext = createContext<(() => void) | null>(null);

/**
 * How to bring the sheet around this back to its resting height, or null when it is not opened to
 * the full height.
 */
export function useSheetShrink(): (() => void) | null {
  return useContext(SheetShrinkContext);
}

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
  const [expanded, setExpanded] = useState(false);
  if (!open && expanded) setExpanded(false);
  const full = bottom && expanded;
  const shrink = useCallback(() => {
    setExpanded(false);
  }, []);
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
        // A menu or picker opened from here takes its own Escape first.
        if (event.key === 'Escape' && !event.defaultPrevented) onClose();
      }}
      className={panelClass(open, bottom, full)}
    >
      {bottom && !full ? <SheetHandle onExpand={setExpanded} onDismiss={onClose} /> : null}
      <SheetShrinkContext value={full ? shrink : null}>
        {open ? children : shown}
      </SheetShrinkContext>
    </Surface>
  );
}

/** Props for {@link SheetHandle}. */
interface SheetHandleProps {
  readonly onExpand: (expanded: boolean) => void;
  readonly onDismiss: () => void;
}

/** The bar at the top of the sheet. Drag it up or press it to expand, or down to close. */
function SheetHandle({ onExpand, onDismiss }: SheetHandleProps): JSX.Element {
  const from = useRef<number | null>(null);
  const dragged = useRef(false);
  return (
    <button
      type="button"
      aria-label="Expand details"
      aria-expanded={false}
      className="flex h-8 w-full shrink-0 cursor-grab touch-none items-center justify-center"
      onPointerDown={(event) => {
        from.current = event.clientY;
        dragged.current = false;
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerUp={(event) => {
        const moved = from.current === null ? 0 : event.clientY - from.current;
        from.current = null;
        if (Math.abs(moved) < DRAG_PX) return;
        dragged.current = true;
        if (moved < 0) onExpand(true);
        else onDismiss();
      }}
      onClick={() => {
        if (!dragged.current) onExpand(true);
        dragged.current = false;
      }}
    >
      <span aria-hidden="true" className="bg-on-surface-variant/40 h-1 w-8 rounded-full" />
    </button>
  );
}

/** Where the panel sits, and how it looks on the way in and out. */
function panelClass(open: boolean, bottom: boolean, full: boolean): string {
  const resting = bottom
    ? cn(
        'inset-x-0 bottom-0 rounded-b-none pb-[env(safe-area-inset-bottom)] [interpolate-size:allow-keywords]',
        full
          ? 'fixed top-0 z-(--z-sheet) h-[100dvh] rounded-none pt-[env(safe-area-inset-top)] animate-in slide-in-from-bottom-24 motion-reduce:animate-none'
          : 'max-h-[60%]',
      )
    : 'top-15 right-2 max-h-[calc(100%-4.25rem)]';
  const gone = cn('pointer-events-none opacity-0', bottom ? 'translate-y-6' : 'translate-x-6');
  return cn(
    full
      ? 'flex flex-col overflow-hidden'
      : 'absolute z-(--z-canvas-chrome) flex flex-col overflow-hidden',
    'transition-[translate,opacity,height,max-height] duration-200 motion-reduce:transition-none',
    resting,
    !open && gone,
  );
}
