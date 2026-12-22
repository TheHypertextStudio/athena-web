import type { Node } from '@xyflow/react';
import { describe, expect, it } from 'vitest';

import { planSpineRect } from '../../src/components/plan-canvas/plan-board';

interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

function node(id: string, { x, y, width, height }: Box, parentId?: string): Node {
  return {
    id,
    position: { x, y },
    data: {},
    style: { width, height },
    ...(parentId === undefined ? {} : { parentId }),
  };
}

describe('planSpineRect', () => {
  it('spans the outcome card and every project container, with room for shadows, ignoring task rows', () => {
    const rect = planSpineRect([
      node('outcome', { x: 0, y: 40, width: 280, height: 160 }),
      node('project-a', { x: 352, y: 0, width: 320, height: 300 }),
      node('project-b', { x: 352, y: 328, width: 320, height: 420 }),
      node('task', { x: 12, y: 900, width: 296, height: 48 }, 'project-b'),
    ]);
    expect(rect).toEqual({ x: -8, y: -8, width: 688, height: 764 });
  });

  it('returns null before the board has a sized node', () => {
    expect(planSpineRect([])).toBeNull();
  });
});
