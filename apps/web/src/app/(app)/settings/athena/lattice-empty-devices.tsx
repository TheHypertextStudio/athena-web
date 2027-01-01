import { EmptyState } from '@docket/ui/components';
import { Computer } from '@docket/ui/icons';
import { Button } from '@docket/ui/primitives';
import type { JSX } from 'react';

import {
  LATTICE_SETUP_URL,
  LATTICE_UNAVAILABLE_REASON_MESSAGE,
  type LatticeUnavailableReason,
} from './lattice-copy';

/** The device-list empty state, including a specific recovery message for a failed grant. */
export function LatticeEmptyDevices({
  isError,
  reason,
  onRetry,
  retrying,
}: {
  readonly isError: boolean;
  readonly reason: LatticeUnavailableReason | null;
  readonly onRetry: () => void;
  readonly retrying: boolean;
}): JSX.Element {
  const canRetry = isError || reason === 'gateway_error' || reason === 'gateway_unreachable';
  // The final device can disappear during a session, so announce this transition.
  return (
    <div role="status">
      {isError || reason ? (
        <EmptyState
          icon={Computer}
          title="Could not load your computers"
          body={
            reason
              ? LATTICE_UNAVAILABLE_REASON_MESSAGE[reason]
              : 'Try again in a moment, or reconnect Lovelace if this keeps happening.'
          }
          frame="none"
          action={
            canRetry ? (
              <Button variant="secondary" onClick={onRetry} disabled={retrying}>
                {retrying ? 'Trying…' : 'Try again'}
              </Button>
            ) : undefined
          }
        />
      ) : (
        <EmptyState
          icon={Computer}
          title="No computers paired"
          body="Install Lattice on a computer, then pair the computer here."
          frame="none"
          action={
            <Button asChild variant="secondary">
              <a href={LATTICE_SETUP_URL} target="_blank" rel="noopener noreferrer">
                Set up Lattice
              </a>
            </Button>
          }
        />
      )}
    </div>
  );
}
