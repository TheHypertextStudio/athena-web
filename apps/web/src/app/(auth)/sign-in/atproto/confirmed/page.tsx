import type { JSX } from 'react';

import { AtprotoConfirmed } from './atproto-confirmed';

/**
 * `/sign-in/atproto/confirmed` — where the ATProto confirm window lands.
 *
 * @remarks
 * Opened by `confirmWithAtproto` (`lib/atproto-confirm.ts`) for a person who is already signed in,
 * so unlike `/sign-in/atproto` it has no signed-in-visitor guard. It reports to the page that
 * opened it and closes.
 *
 * @returns The landing page.
 */
export default function AtprotoConfirmedPage(): JSX.Element {
  return <AtprotoConfirmed />;
}
