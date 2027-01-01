'use client';

/**
 * `pickers/overlay-failure-notice` — a failure inside a picker or palette overlay.
 *
 * @remarks
 * A list that could not load, or a change the overlay could not save, is said as a notice while the
 * overlay stays as it is. See `docs/engineering/specs/error-presentation.md`.
 */
import type { JSX } from 'react';

import { FailureNotice, type FailureNoticeAction } from '@/components/feedback';

/** What an overlay says beneath a failure that has no retry of its own. */
const REOPEN_HINT = 'Close and reopen to try again.';

/** Props for {@link OverlayFailureNotice}. */
export interface OverlayFailureNoticeProps {
  /** Application-owned copy naming what did not work. */
  readonly title: string;
  /** What the person can rely on or do next; defaults to reopening the overlay. */
  readonly children?: string | undefined;
  /** A retry, when the overlay can re-issue the failed step itself. */
  readonly action?: FailureNoticeAction | undefined;
}

/** A failure inside a picker or palette, said as a notice while the overlay stays as it is. */
export function OverlayFailureNotice({
  title,
  children = REOPEN_HINT,
  action,
}: OverlayFailureNoticeProps): JSX.Element {
  return <FailureNotice title={title} detail={children} action={action} />;
}
