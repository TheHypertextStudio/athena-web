'use client';

/** Context allowing Library hosts (full page, side panel, peek sheet) to claim full-bleed viewers. */
import { createContext, useContext } from 'react';

/** Layout contract shared between a viewer host and inline artifact viewers. */
export interface ViewerHostState {
  /** When true, viewers drop their outer card chrome and fill the host viewport edge-to-edge. */
  readonly bleed: boolean;
  /** Optional DOM slot inside the host's unified header bar for viewer controls. */
  readonly toolbarSlot: HTMLDivElement | null;
}

const DEFAULT_VIEWER_HOST: ViewerHostState = { bleed: false, toolbarSlot: null };

/** React context providing the active {@link ViewerHostState} to nested artifact viewers. */
export const ViewerHostContext = createContext<ViewerHostState>(DEFAULT_VIEWER_HOST);

/** Read whether the viewer sits inside a full-bleed Library host and its optional toolbar slot. */
export function useViewerHost(): ViewerHostState {
  return useContext(ViewerHostContext);
}
