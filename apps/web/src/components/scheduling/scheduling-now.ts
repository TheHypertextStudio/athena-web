'use client';

import { createContext, useContext } from 'react';

import type { ScheduleItem } from './scheduling-types';

/** The instant the canvas draws its current-time line at, or `undefined` when it draws none. */
export const SchedulingNowContext = createContext<string | undefined>(undefined);

/**
 * Whether the current-time line crosses an item.
 *
 * @param item - The timed item being rendered.
 * @returns `true` while the canvas's current instant falls inside the item.
 */
export function useIsScheduleItemRunning(item: Pick<ScheduleItem, 'startsAt' | 'endsAt'>): boolean {
  const now = useContext(SchedulingNowContext);
  if (now === undefined) return false;
  const instant = Date.parse(now);
  return Date.parse(item.startsAt) <= instant && instant < Date.parse(item.endsAt);
}
