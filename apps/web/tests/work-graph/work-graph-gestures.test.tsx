import { cleanup, createEvent, fireEvent, render, screen } from '@testing-library/react';
import { type JSX, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { useGraphGestures } from '@/components/work-graph/use-graph-gestures';
import type { Camera } from '@/components/work-graph/work-graph-camera';

const taps = { onTap: vi.fn(), onDoubleTap: vi.fn() };
let camera: Camera;

const jump = (change: (now: Camera) => Camera): void => {
  camera = change(camera);
};

function Surface(): JSX.Element {
  const [host, setHost] = useState<HTMLElement | null>(null);
  const gestures = useGraphGestures(host, jump, taps);
  return (
    <div
      ref={setHost}
      data-testid="surface"
      onPointerDown={gestures.onPointerDown}
      onPointerMove={gestures.onPointerMove}
      onPointerUp={gestures.onPointerUp}
      onPointerCancel={gestures.onPointerCancel}
    />
  );
}

type Press = 'pointerDown' | 'pointerMove' | 'pointerUp' | 'pointerCancel';

/** Send a pointer event. jsdom has no pointer positions, so they are set by hand. */
function press(kind: Press, x: number, y: number, pointerId = 1): void {
  const surface = screen.getByTestId('surface');
  const event = createEvent[kind](surface, { button: 0 });
  Object.defineProperties(event, {
    pointerId: { value: pointerId },
    clientX: { value: x },
    clientY: { value: y },
    button: { value: 0 },
  });
  fireEvent(surface, event);
}

beforeEach(() => {
  camera = { x: 0, y: 0, zoom: 1 };
  Element.prototype.setPointerCapture = vi.fn();
  render(<Surface />);
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

describe('moving the graph by hand', () => {
  it('drags with one finger, and does not count that as a tap', () => {
    press('pointerDown', 100, 100);
    press('pointerMove', 130, 110);
    press('pointerMove', 160, 120);
    press('pointerUp', 160, 120);

    expect(camera).toEqual({ x: 60, y: 20, zoom: 1 });
    expect(taps.onTap).not.toHaveBeenCalled();
  });

  it('zooms with two fingers around the point between them', () => {
    press('pointerDown', 100, 100, 1);
    press('pointerDown', 200, 100, 2);
    press('pointerMove', 100, 101, 1);
    press('pointerMove', 300, 101, 2);

    expect(camera.zoom).toBeCloseTo(2, 1);
    press('pointerUp', 300, 101, 2);
    press('pointerUp', 100, 101, 1);
    expect(taps.onTap).not.toHaveBeenCalled();
  });

  it('tells a tap from a double tap', () => {
    press('pointerDown', 50, 60);
    press('pointerUp', 50, 60);
    expect(taps.onTap).toHaveBeenCalledWith({ x: 50, y: 60 });

    press('pointerDown', 52, 60);
    press('pointerUp', 52, 60);
    expect(taps.onDoubleTap).toHaveBeenCalledWith({ x: 52, y: 60 });
    expect(taps.onTap).toHaveBeenCalledTimes(1);
  });

  it('forgets a press that the system took over', () => {
    press('pointerDown', 50, 60);
    press('pointerCancel', 50, 60);
    press('pointerMove', 90, 90);
    press('pointerUp', 90, 90);

    expect(camera).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(taps.onTap).not.toHaveBeenCalled();
  });

  it('pans with the wheel, and zooms with it while Control is held', () => {
    const surface = screen.getByTestId('surface');
    fireEvent.wheel(surface, { deltaX: 10, deltaY: 30 });
    expect(camera).toEqual({ x: -10, y: -30, zoom: 1 });

    fireEvent.wheel(surface, { deltaY: -100, ctrlKey: true });
    expect(camera.zoom).toBeGreaterThan(1.2);
  });
});
