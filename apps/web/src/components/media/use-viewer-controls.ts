'use client';

/** When the full-size view shows its controls. */
import {
  type KeyboardEventHandler,
  type PointerEvent,
  type PointerEventHandler,
  type RefObject,
  useEffect,
  useRef,
  useState,
} from 'react';

/** How long the controls stay after the last movement, press or key. */
const REST_MS = 3000;
/** Two taps closer together than this are one double tap. */
const DOUBLE_TAP_MS = 300;

/** What {@link useViewerControls} gives the view. */
export interface ViewerControls {
  /** For the element around the media and its controls. */
  readonly ref: RefObject<HTMLDivElement | null>;
  readonly hidden: boolean;
  readonly watch: ControlsWatch;
  /** For the area the media fills. */
  readonly onStageClick: () => void;
}

/**
 * Hides the controls after a moment without use, and shows them again on the next sign of someone.
 *
 * @remarks
 * A mouse shows them by moving and keeps them by resting on one, and its click is `onPress`. A
 * finger cannot hover, so a tap shows or hides them and a double tap is `onPress`. A control that
 * the keyboard is on is never hidden.
 */
export function useViewerControls(
  mode: 'fade' | 'stay' | 'fixed',
  onPress: (() => void) | undefined,
): ViewerControls {
  const ref = useRef<HTMLDivElement>(null);
  const touching = useRef(false);
  const typing = useRef(false);
  const lastTap = useRef(-DOUBLE_TAP_MS);
  const [visible, setVisible] = useState(true);
  const [uses, setUses] = useState(0);
  useEffect(() => {
    if (!visible || mode !== 'fade') return undefined;
    const timer = setTimeout(() => {
      if (!inUse(ref.current, typing.current, touching.current)) setVisible(false);
    }, REST_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [visible, mode, uses]);
  // A video that stops, or reaches its end, needs its controls back.
  useEffect(() => {
    if (mode !== 'fade') setVisible(true);
  }, [mode]);
  const show = (): void => {
    setVisible(true);
    setUses((count) => count + 1);
  };
  return {
    ref,
    hidden: !visible && mode !== 'fixed',
    watch: {
      onPointerDownCapture: (event: PointerEvent) => {
        touching.current = event.pointerType === 'touch';
        typing.current = false;
        setUses((count) => count + 1);
      },
      onPointerMove: (event: PointerEvent) => {
        if (event.pointerType !== 'touch') show();
      },
      onKeyDown: () => {
        typing.current = true;
        show();
      },
    },
    onStageClick: () => {
      if (!touching.current) {
        onPress?.();
        return;
      }
      const now = performance.now();
      if (now - lastTap.current < DOUBLE_TAP_MS) onPress?.();
      lastTap.current = now;
      setVisible((shown) => !shown);
    },
  };
}

/** Listeners for the whole view, which notice that someone is there. */
interface ControlsWatch {
  readonly onPointerDownCapture: PointerEventHandler;
  readonly onPointerMove: PointerEventHandler;
  readonly onKeyDown: KeyboardEventHandler;
}

/**
 * Whether the keyboard or a resting mouse is on one of the controls. A tap focuses a control too, so
 * focus alone does not mean that someone is using the keyboard.
 */
function inUse(view: HTMLElement | null, typing: boolean, touching: boolean): boolean {
  if (!view) return false;
  const control = ':is(button, a, input)';
  if (typing && view.querySelector(`${control}:focus`)) return true;
  return !touching && view.querySelector(`${control}:hover`) !== null;
}
