import { describe, expect, it } from 'vitest';

import { spineElbowPath } from '@/components/plan-canvas/plan-link-edge';

describe('spineElbowPath', () => {
  it('runs straight down the spine and turns right into the container', () => {
    expect(spineElbowPath(16, 124, 36, 300)).toBe('M 16,124 L 16,290 Q 16,300 26,300 L 36,300');
  });

  it('shrinks the elbow when the container sits closer than the radius', () => {
    expect(spineElbowPath(16, 124, 20, 300)).toBe('M 16,124 L 16,296 Q 16,300 20,300 L 20,300');
  });
});
