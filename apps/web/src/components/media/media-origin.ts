'use client';

/** Where a piece of media sits, such as a task's description, for the full-size view to say. */
import { createContext, useContext } from 'react';

const MediaOriginContext = createContext<string | null>(null);

/** Names the place the media inside comes from. */
export const MediaOriginProvider = MediaOriginContext.Provider;

/** The place the surrounding media comes from, or `null` where nobody named it. */
export function useMediaOrigin(): string | null {
  return useContext(MediaOriginContext);
}
