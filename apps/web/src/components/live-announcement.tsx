'use client';

/** Polite screen-reader live region portaled outside interactive editors. */
import { type JSX, useSyncExternalStore } from 'react';
import { createPortal } from 'react-dom';

/** Props for {@link LiveAnnouncement}. */
export interface LiveAnnouncementProps {
  /** Transient status sentence announced politely to assistive technology. */
  readonly message: string;
}

/**
 * Render an off-screen polite live region directly under `document.body`.
 *
 * Portaling `[aria-live]` out of `.ProseMirror` keeps Radix `aria-hidden` from descending into the
 * editor to spare the live region and setting `aria-hidden` on sibling document nodes, which makes
 * ProseMirror's `DOMObserver` rebuild the document and destroy React node views.
 */
export function LiveAnnouncement({ message }: LiveAnnouncementProps): JSX.Element | null {
  const mounted = useSyncExternalStore(noopSubscribe, getClientSnapshot, getServerSnapshot);
  if (!mounted) return null;
  return createPortal(
    <p aria-live="polite" aria-atomic="true" className="sr-only">
      {message}
    </p>,
    document.body,
  );
}

function noopSubscribe(): () => void {
  return () => undefined;
}

function getClientSnapshot(): boolean {
  return true;
}

function getServerSnapshot(): boolean {
  return false;
}
