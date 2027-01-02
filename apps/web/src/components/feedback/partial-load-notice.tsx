'use client';

/**
 * `components/feedback/partial-load-notice` — one part of a page did not answer while the rest of
 * it is still usable.
 *
 * @remarks
 * A page composes several reads. When one read fails after the page already has content, the
 * content stays and a notice names what did not load, with the retry on it. A read that fails with
 * nothing to show is `LoadFailure` instead; see `docs/engineering/specs/error-presentation.md`.
 */
import type { JSX } from 'react';

import { FailureNotice } from './failure-notice';

/** Props for {@link PartialLoadNotice}. */
export interface PartialLoadNoticeProps {
  /** Application-owned copy naming what did not answer ("Could not refresh this project"). */
  readonly title: string;
  /** Re-issue the read that failed. */
  readonly onRetry: () => void;
  /** What the person can rely on meanwhile, when that is worth saying. */
  readonly children?: string | undefined;
}

/** A partial failure said as a notice beside the content that still loaded. */
export function PartialLoadNotice({
  title,
  onRetry,
  children,
}: PartialLoadNoticeProps): JSX.Element {
  return (
    <FailureNotice
      title={title}
      detail={children}
      action={{ label: 'Try again', onSelect: onRetry }}
    />
  );
}
