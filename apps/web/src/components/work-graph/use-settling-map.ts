'use client';

/** Slide items to their new places when the graph is regrouped or filtered. */
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';
import { useCallback, useEffect, useRef, useState } from 'react';

import { prefersReducedMotion } from '@/lib/motion';

import { animateFor } from './use-graph-camera';
import { mix } from './work-graph-camera';
import type { ScreenRect } from './work-graph-lines';

const SLIDE_MS = 480;

/** Where items are while they move, in graph units. */
export interface SettlingMap {
  readonly place: (item: MapItem) => ScreenRect;
  readonly moving: boolean;
}

interface Slide {
  readonly map: WorkGraphMap;
  readonly from: ReadonlyMap<string, ScreenRect>;
  readonly progress: number;
}

/** The rectangle of an item that was not there before: it opens out from its own middle. */
const opening = (item: MapItem): ScreenRect => ({
  x: item.x + item.width / 2,
  y: item.y + item.height / 2,
  width: 1,
  height: 1,
});

const NOWHERE: ReadonlyMap<string, ScreenRect> = new Map();

/**
 * Follow a layout, sliding from the previous one when it changes.
 *
 * @param map - The layout to settle into.
 */
export function useSettlingMap(map: WorkGraphMap): SettlingMap {
  const [slide, setSlide] = useState<Slide>({ map, from: NOWHERE, progress: 1 });
  const previous = useRef(map);
  useEffect(() => {
    const before = previous.current;
    previous.current = map;
    if (before === map || before.items.size === 0 || prefersReducedMotion()) {
      setSlide({ map, from: NOWHERE, progress: 1 });
      return undefined;
    }
    return animateFor(SLIDE_MS, (progress) => {
      setSlide({ map, from: before.items, progress: 1 - (1 - progress) ** 3 });
    });
  }, [map]);

  const moving = slide.map === map && slide.progress < 1;
  const place = useCallback(
    (item: MapItem): ScreenRect => {
      if (!moving) return item;
      const from = slide.from.get(item.id) ?? opening(item);
      return {
        x: mix(from.x, item.x, slide.progress),
        y: mix(from.y, item.y, slide.progress),
        width: mix(from.width, item.width, slide.progress),
        height: mix(from.height, item.height, slide.progress),
      };
    },
    [moving, slide],
  );
  return { place, moving };
}
