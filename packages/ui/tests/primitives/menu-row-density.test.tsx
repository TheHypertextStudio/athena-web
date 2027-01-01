import { describe, expect, it } from 'vitest';

import { MENU_METRICS, menuItemClass } from '../../src/primitives';

describe('menu row height', () => {
  it('is 32 pixels with a mouse and the 44 pixel spec row on touch', () => {
    expect(MENU_METRICS.pointerMinHeightPx).toBe(32);
    expect(MENU_METRICS.minHeightPx).toBe(44);
    expect(menuItemClass('standard').split(' ')).toEqual(
      expect.arrayContaining([
        MENU_METRICS.pointerMinHeight,
        MENU_METRICS.pointerPaddingY,
        MENU_METRICS.minHeight,
        MENU_METRICS.paddingY,
      ]),
    );
  });
});
