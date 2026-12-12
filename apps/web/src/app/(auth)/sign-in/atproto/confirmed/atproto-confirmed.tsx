'use client';

import { type JSX, useEffect } from 'react';

import { ATPROTO_CONFIRM_MESSAGE, type AtprotoConfirmMessage } from '@/lib/atproto-confirm';

/**
 * Tell the opener how the confirmation ended, then close. The line below only shows if the
 * browser keeps the window open (for one the person opened themselves).
 */
export function AtprotoConfirmed(): JSX.Element {
  useEffect(() => {
    const message: AtprotoConfirmMessage = {
      type: ATPROTO_CONFIRM_MESSAGE,
      error: new URLSearchParams(window.location.search).get('error'),
    };
    const opener = window.opener as Window | null;
    opener?.postMessage(message, window.location.origin);
    window.close();
  }, []);
  return (
    <main className="flex min-h-dvh items-center justify-center p-6">
      <p className="text-body-large text-on-surface-variant">You can close this window.</p>
    </main>
  );
}
