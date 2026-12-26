import { describe, expect, it } from 'vitest';

import { rowSideRoute } from '@/components/plan-canvas/plan-dependency-edge';

describe('rowSideRoute', () => {
  it('runs down the left of two rows and points into the second', () => {
    expect(rowSideRoute({ x: 8, y: 88 }, { x: 8, y: 124 })).toEqual({
      path: 'M 8,88 L 6,88 Q 2,88 2,92 L 2,120 Q 2,124 6,124 L 8,124',
      labelX: 2,
      labelY: 106,
    });
  });

  it('runs up when the row it points into sits higher', () => {
    expect(rowSideRoute({ x: 8, y: 124 }, { x: 8, y: 88 }).path).toBe(
      'M 8,124 L 6,124 Q 2,124 2,120 L 2,92 Q 2,88 6,88 L 8,88',
    );
  });

  it('stays left of both rows when one is an indented subtask', () => {
    expect(rowSideRoute({ x: 28, y: 88 }, { x: 8, y: 124 }).labelX).toBe(2);
    expect(rowSideRoute({ x: 8, y: 88 }, { x: 28, y: 124 }).labelX).toBe(2);
  });
});
