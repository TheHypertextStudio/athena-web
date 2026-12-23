'use client';

/** Lets a work entry ask the page around it to move on to the run that replaced it. */
import { createContext, use } from 'react';

/** Show one run once the page has loaded it. */
export type FollowWork = (sessionId: string) => void;

/**
 * Set by a page that shows one selected run at a time. A host that lists every run leaves it unset,
 * because the new run appears there by itself.
 */
export const FollowWorkContext = createContext<FollowWork | null>(null);

/** The surrounding page's {@link FollowWork}, or `null` where every run is already listed. */
export function useFollowWork(): FollowWork | null {
  return use(FollowWorkContext);
}
