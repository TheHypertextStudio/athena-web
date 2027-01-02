import { describe, expect, it } from 'vitest';

import { squareLine } from '../src/lines';

const box = (x: number, y: number) => ({ x, y, width: 100, height: 60 });

describe('a line that runs in straight runs', () => {
  it('stays level between boxes that are level', () => {
    const points = [
      { x: 90, y: 30 },
      { x: 210, y: 30 },
    ];

    expect(squareLine(points, box(0, 0), box(200, 0))).toEqual([
      { x: 100, y: 30 },
      { x: 200, y: 30 },
    ]);
  });

  it('steps down to a box that is drawn lower than its place', () => {
    const path = squareLine(
      [
        { x: 100, y: 30 },
        { x: 200, y: 30 },
      ],
      box(0, 0),
      box(200, 50),
    );

    expect(path).toEqual([
      { x: 100, y: 30 },
      { x: 150, y: 30 },
      { x: 150, y: 64 },
      { x: 200, y: 64 },
    ]);
  });

  it('meets a box below its corner at the end of a longer route', () => {
    const path = squareLine(
      [
        { x: 100, y: 30 },
        { x: 150, y: 30 },
        { x: 150, y: 300 },
        { x: 200, y: 300 },
      ],
      box(0, 0),
      box(200, 310),
    );

    expect(path.slice(2)).toEqual([
      { x: 150, y: 324 },
      { x: 200, y: 324 },
    ]);
  });
});
