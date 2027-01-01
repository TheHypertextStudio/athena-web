import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Camera } from '../src/camera';
import { type GesturePointer, GestureTracker, keyMove, wheelCamera } from '../src/gestures';
import { animateFor, easeCamera, easeSlide, placeBetween } from '../src/motion';

import { mapOf, modelOf } from './fixture';

const START: Camera = { x: 0, y: 0, zoom: 1 };
const box = document.createElement('div');
box.setPointerCapture = () => undefined;

const pointer = (x: number, y: number, pointerId = 1, button = 0): GesturePointer => ({
  pointerId,
  button,
  clientX: x,
  clientY: y,
  currentTarget: box,
});

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['requestAnimationFrame', 'cancelAnimationFrame', 'performance'] });
});
afterEach(() => {
  vi.useRealTimers();
});

describe('moving over time', () => {
  it('starts and ends where it should', () => {
    for (const ease of [easeCamera, easeSlide]) {
      expect(ease(0)).toBeCloseTo(0);
      expect(ease(1)).toBeCloseTo(1);
      expect(ease(0.75)).toBeGreaterThan(ease(0.25));
    }
  });

  it('runs until its time is up, and stops early when told to', () => {
    const steps: number[] = [];
    animateFor(100, (progress) => steps.push(progress));
    vi.advanceTimersByTime(300);
    expect(steps.at(-1)).toBe(1);
    const count = steps.length;
    vi.advanceTimersByTime(300);
    expect(steps).toHaveLength(count);

    const stopped = vi.fn();
    animateFor(100, stopped)();
    vi.advanceTimersByTime(300);
    expect(stopped).not.toHaveBeenCalled();
  });

  it('slides an item from its old place and opens a new one from its middle', () => {
    const { items } = mapOf(modelOf());
    const [item] = items.values();
    if (item === undefined) throw new Error('The graph is empty');
    const old = new Map([[item.id, { ...item, x: item.x + 100 }]]);
    expect(placeBetween(old, item, 0).x).toBe(item.x + 100);
    expect(placeBetween(old, item, 0.5).x).toBe(item.x + 50);
    expect(placeBetween(new Map(), item, 0)).toMatchObject({ width: 1, height: 1 });
    expect(placeBetween(new Map(), item, 1)).toMatchObject({ x: item.x, width: item.width });
  });
});

describe('gestures', () => {
  function track() {
    const tracker = new GestureTracker();
    const taps = { onTap: vi.fn(), onDoubleTap: vi.fn() };
    let camera = START;
    const move = (event: GesturePointer) => {
      tracker.move(event, (next) => {
        camera = next(camera);
      });
    };
    return { tracker, taps, move, camera: () => camera };
  }

  it('taps, and taps twice', () => {
    const { tracker, taps } = track();
    for (let time = 0; time < 2; time += 1) {
      tracker.down(pointer(10, 10));
      tracker.up(pointer(11, 10), taps);
    }
    expect(taps.onTap).toHaveBeenCalledExactlyOnceWith({ x: 11, y: 10 });
    expect(taps.onDoubleTap).toHaveBeenCalledOnce();
  });

  it('counts two slow taps as two taps', () => {
    const { tracker, taps } = track();
    tracker.down(pointer(10, 10));
    tracker.up(pointer(10, 10), taps);
    vi.advanceTimersByTime(1000);
    tracker.down(pointer(10, 10));
    tracker.up(pointer(10, 10), taps);
    expect(taps.onTap).toHaveBeenCalledTimes(2);
  });

  it('drags without tapping', () => {
    const { tracker, taps, move, camera } = track();
    tracker.down(pointer(0, 0));
    move(pointer(3, 0));
    expect(camera()).toEqual(START);
    move(pointer(33, 20));
    tracker.up(pointer(33, 20), taps);
    expect(camera()).toMatchObject({ x: 30, y: 20, zoom: 1 });
    expect(taps.onTap).not.toHaveBeenCalled();
  });

  it('zooms between two fingers', () => {
    const { tracker, move, camera } = track();
    tracker.down(pointer(100, 100, 1));
    tracker.down(pointer(200, 100, 2));
    move(pointer(200, 100, 2));
    move(pointer(300, 100, 2));
    expect(camera().zoom).toBeCloseTo(2);
  });

  it('ignores other buttons and pointers it does not know', () => {
    const { tracker, taps, move, camera } = track();
    tracker.down(pointer(0, 0, 1, 2));
    move(pointer(50, 50));
    tracker.up(pointer(50, 50), taps);
    expect(camera()).toEqual(START);
    expect(taps.onTap).not.toHaveBeenCalled();
  });

  it('pans with a wheel and zooms when Control is held', () => {
    const wheel = (facts: WheelEventInit) =>
      wheelCamera(START, new WheelEvent('wheel', facts), box);
    expect(wheel({ deltaX: 5, deltaY: 10 })).toEqual({ x: -5, y: -10, zoom: 1 });
    expect(wheel({ deltaY: -10, ctrlKey: true }).zoom).toBeGreaterThan(1);
    expect(wheel({ deltaY: 100, metaKey: true }).zoom).toBeLessThan(1);
  });

  it('pans and zooms with keys, and leaves every other key alone', () => {
    const press = (facts: KeyboardEventInit) =>
      keyMove(new KeyboardEvent('keydown', facts), { width: 100, height: 100 });
    expect(press({ key: 'ArrowLeft' })?.(START)).toMatchObject({ x: 80, y: 0 });
    expect(press({ key: '+' })?.(START).zoom).toBeCloseTo(1.25);
    expect(press({ key: 'a' })).toBeNull();
    expect(press({ key: '+', metaKey: true })).toBeNull();
  });
});
