/**
 * Durable Docket ownership for personal Athena work submitted through Lovelace Lattice.
 *
 * @module
 */
import type { LatticeConnectionRow } from '../routes/lattice-connection';
import type { AthenaAssignmentRow } from './assignments';
import { prepareLatticeAssignment } from './lattice-delegations/prepare';
import type {
  LatticeDelegationDependencies,
  LatticeDelegationSweepOptions,
  LatticeDelegationSweepResult,
} from './lattice-delegations/types';

export type {
  LatticeDelegationDependencies,
  LatticeDelegationSweepOptions,
  LatticeDelegationSweepResult,
};

export { cancelLatticeDelegation } from './lattice-delegations/cancellation';
export { submitPreparedLatticeDelegation } from './lattice-delegations/submit';
export { sweepLatticeDelegations } from './lattice-delegations/sweep';

/**
 * Create the Docket session and prepared delegation before any relay request can leave Docket.
 */
export async function prepareLatticeAssignmentRun(
  assignment: AthenaAssignmentRow,
  actorId: string,
  prompt: string,
  externalRunRef: string,
  connection: LatticeConnectionRow,
  now: Date,
  deps: LatticeDelegationDependencies,
): Promise<string> {
  return await prepareLatticeAssignment({
    assignment,
    actorId,
    prompt,
    externalRunRef,
    connection,
    now,
    deps,
  });
}
