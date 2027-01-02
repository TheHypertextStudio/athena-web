/** Lines between boxes run through the gaps and never pass behind a box. */
import { describe, expect, it } from 'vitest';

import type { GraphPoint } from '../src/work-graph-arrange';
import { type Obstacle, routeAround } from '../src/work-graph-route';

const box = (id: string, x: number) => ({ id, x, y: 0, width: 200, height: 100 });

/** Whether any straight run of a line passes through the inside of a box. */
function passesThrough(points: readonly GraphPoint[], inside: Obstacle): boolean {
  return points.slice(1).some((to, index) => {
    const from = points[index] ?? to;
    return (
      Math.max(from.x, to.x) > inside.x &&
      Math.min(from.x, to.x) < inside.x + inside.width &&
      Math.max(from.y, to.y) > inside.y &&
      Math.min(from.y, to.y) < inside.y + inside.height
    );
  });
}

describe('routeAround', () => {
  const first = box('first', 0);
  const middle = box('middle', 300);
  const last = box('last', 600);
  const request = { key: 'first>last', from: first, to: last };

  it('goes around a box that sits between the two ends', () => {
    const route = routeAround([first, middle, last], [request]).get(request.key) ?? [];

    expect(route.length).toBeGreaterThan(2);
    expect(passesThrough(route, middle)).toBe(false);
  });

  it('turns only at right angles', () => {
    const route = routeAround([first, middle, last], [request]).get(request.key) ?? [];

    for (const [index, to] of route.slice(1).entries()) {
      const from = route[index] ?? to;
      expect(from.x === to.x || from.y === to.y).toBe(true);
    }
  });

  it('leaves the lines to be drawn directly when there are too many boxes to follow', () => {
    const many = Array.from({ length: 201 }, (_, index) => box(String(index), index * 300));

    expect(routeAround(many, [request]).size).toBe(0);
  });
});
