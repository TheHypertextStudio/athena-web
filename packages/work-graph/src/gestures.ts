/** Drag, pinch, wheel, tap and double-tap on the graph, for a mouse, a trackpad, a pen or fingers. */
import type { GraphPoint } from '@docket/work/work-graph-arrange';

import { type Camera, type Viewport, zoomAt } from './camera';

/** Moves the camera at once. */
export type MoveCamera = (next: (camera: Camera) => Camera) => void;

/** What a tap does. The point is in screen pixels from the graph's top left. */
export interface GraphTaps {
  readonly onTap: (at: GraphPoint) => void;
  readonly onDoubleTap: (at: GraphPoint) => void;
}

/** The parts of a pointer event that gestures need. Both the DOM's and React's have them. */
export interface GesturePointer {
  readonly pointerId: number;
  readonly button: number;
  readonly clientX: number;
  readonly clientY: number;
  readonly currentTarget: Pick<Element, 'getBoundingClientRect' | 'setPointerCapture'>;
}

/** A press that travels further than this is a drag. */
const TAP_SLOP = 5;
const DOUBLE_TAP_MS = 340;
const DOUBLE_TAP_SLOP = 24;

/** Whether a wheel event asks to zoom. Browsers report a trackpad pinch as a wheel with Control. */
export const zooms = (event: Pick<WheelEvent, 'ctrlKey' | 'metaKey'>): boolean =>
  event.ctrlKey || event.metaKey;

/** Pan or zoom for one wheel event. */
export function wheelCamera(camera: Camera, event: WheelEvent, host: Element): Camera {
  if (!zooms(event)) {
    return { ...camera, x: camera.x - event.deltaX, y: camera.y - event.deltaY };
  }
  // A mouse wheel moves in large steps and a trackpad pinch in small ones.
  const speed = Math.abs(event.deltaY) > 40 ? 0.003 : 0.011;
  return zoomAt(camera, pointIn(host, event), Math.exp(-event.deltaY * speed));
}

interface Pinch {
  readonly distance: number;
  readonly middle: GraphPoint;
}

const distance = (a: GraphPoint, b: GraphPoint) => Math.hypot(a.x - b.x, a.y - b.y);

function pointIn(
  element: Pick<Element, 'getBoundingClientRect'>,
  event: Pick<MouseEvent, 'clientX' | 'clientY'>,
): GraphPoint {
  const box = element.getBoundingClientRect();
  return { x: event.clientX - box.left, y: event.clientY - box.top };
}

const PAN_STEP = 80;

const PAN_KEYS: Readonly<Record<string, readonly [number, number]>> = {
  ArrowLeft: [PAN_STEP, 0],
  ArrowRight: [-PAN_STEP, 0],
  ArrowUp: [0, PAN_STEP],
  ArrowDown: [0, -PAN_STEP],
};

const ZOOM_KEYS: Readonly<Record<string, number>> = { '+': 1.25, '=': 1.25, '-': 0.8 };

/** What a key does to the camera: arrows pan, plus and minus zoom. Null for any other key. */
export function keyMove(
  event: Pick<KeyboardEvent, 'key' | 'metaKey' | 'ctrlKey' | 'altKey'>,
  view: Pick<Viewport, 'width' | 'height'>,
): ((camera: Camera) => Camera) | null {
  if (event.metaKey || event.ctrlKey || event.altKey) return null;
  const pan = PAN_KEYS[event.key];
  if (pan !== undefined) {
    return (camera) => ({ ...camera, x: camera.x + pan[0], y: camera.y + pan[1] });
  }
  const zoom = ZOOM_KEYS[event.key];
  if (zoom === undefined) return null;
  return (camera) => zoomAt(camera, { x: view.width / 2, y: view.height / 2 }, zoom);
}

/** Follows the pointers on one graph and turns them into camera moves and taps. */
export class GestureTracker {
  private readonly points = new Map<number, GraphPoint>();
  private travelled = 0;
  private pinch: Pinch | null = null;
  private lastTap: { readonly time: number; readonly at: GraphPoint } | null = null;

  down(event: GesturePointer): void {
    if (event.button !== 0) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    this.points.set(event.pointerId, pointIn(event.currentTarget, event));
    this.travelled = this.points.size === 1 ? 0 : Infinity;
    this.pinch = null;
  }

  move(event: GesturePointer, jump: MoveCamera): void {
    const from = this.points.get(event.pointerId);
    if (from === undefined) return;
    const to = pointIn(event.currentTarget, event);
    this.points.set(event.pointerId, to);
    if (this.points.size === 1) this.drag(from, to, jump);
    else this.spread(jump);
  }

  up(event: GesturePointer, taps: GraphTaps): void {
    if (this.cancel(event)) this.endPress(pointIn(event.currentTarget, event), taps);
  }

  /** Forget a pointer. Returns whether it was being followed. */
  cancel(event: Pick<GesturePointer, 'pointerId'>): boolean {
    this.pinch = null;
    return this.points.delete(event.pointerId);
  }

  private drag(from: GraphPoint, to: GraphPoint, jump: MoveCamera): void {
    this.travelled += distance(from, to);
    if (this.travelled <= TAP_SLOP) return;
    jump((camera) => ({ ...camera, x: camera.x + to.x - from.x, y: camera.y + to.y - from.y }));
  }

  /** Move and zoom with two pointers. */
  private spread(jump: MoveCamera): void {
    const [a, b] = [...this.points.values()];
    if (a === undefined || b === undefined) return;
    const last = this.pinch;
    const pinch = {
      distance: Math.max(1, distance(a, b)),
      middle: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 },
    };
    this.pinch = pinch;
    if (last === null) return;
    jump((camera) =>
      zoomAt(
        {
          ...camera,
          x: camera.x + pinch.middle.x - last.middle.x,
          y: camera.y + pinch.middle.y - last.middle.y,
        },
        pinch.middle,
        pinch.distance / last.distance,
      ),
    );
  }

  private endPress(at: GraphPoint, taps: GraphTaps): void {
    if (this.travelled > TAP_SLOP) return;
    const now = performance.now();
    const last = this.lastTap;
    if (last && now - last.time < DOUBLE_TAP_MS && distance(last.at, at) < DOUBLE_TAP_SLOP) {
      this.lastTap = null;
      taps.onDoubleTap(at);
      return;
    }
    this.lastTap = { time: now, at };
    taps.onTap(at);
  }
}
