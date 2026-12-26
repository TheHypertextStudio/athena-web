'use client';

import type { ViewTarget } from '@docket/work/view-contract';
import type { JSX } from 'react';

import { LiveSessionPill } from '@/components/my-work/live-session-pill';

import type { WorkViewRowFor } from './renderer-types';

/** Props for {@link WorkRowLiveSession}. */
export interface WorkRowLiveSessionProps {
  /** Projected work-view row currently being rendered. */
  readonly row: WorkViewRowFor<ViewTarget>;
  /** Target route opened when a person clicks the live session pill. */
  readonly href: string;
}

/** Render the live agent session pill when a task row carries an active or failed session. */
export function WorkRowLiveSession({ row, href }: WorkRowLiveSessionProps): JSX.Element | null {
  if (row.target !== 'task' || row.liveSession === null) return null;
  return (
    <LiveSessionPill
      status={row.liveSession.status}
      href={href}
      className="relative z-10 shrink-0"
    />
  );
}
