'use client';

/** Slide items to their new places when the graph is regrouped or filtered. */
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';
import { useCallback, useEffect, useRef, useState } from 'react';

import { prefersReducedMotion } from '@/lib/motion';

import type { ScreenRect } from '@docket/work-graph/lines';
import { animateFor, easeSlide, placeBetween, SLIDE_MS } from '@docket/work-graph/motion';

/** Where items are while they move, in graph units. */
export interface SettlingMap {
  readonly place: (item: MapItem) => ScreenRect;
  readonly moving: boolean;
}

interface Slide {
  readonly map: WorkGraphMap;
  readonly from: WorkGraphMap['items'];
  readonly progress: number;
}

const NOWHERE: WorkGraphMap['items'] = new Map();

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
      setSlide({ map, from: before.items, progress: easeSlide(progress) });
    });
  }, [map]);

  const moving = slide.map === map && slide.progress < 1;
  const place = useCallback(
    (item: MapItem): ScreenRect => {
      return moving ? placeBetween(slide.from, item, slide.progress) : item;
    },
    [moving, slide],
  );
  return { place, moving };
}
