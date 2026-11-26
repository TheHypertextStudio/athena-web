/**
 * Invitee-facing workspace invitation landing page.
 *
 * @remarks
 * Protected by the parent `(app)` layout, which redirects signed-out invitees through `/sign-in`
 * with `callbackURL` pointing back to this invitation link.
 */
import type { JSX } from 'react';

import InvitationAcceptClient from './invitation-accept-client';

/** Render the workspace invitation preview and acceptance flow. */
export default function InvitationAcceptPage(): JSX.Element {
  return <InvitationAcceptClient />;
}
