/**
 * Recovering personal Athena work held up or stopped by the device it was sent to.
 *
 * @remarks
 * Docket never moves work to another device by itself (see "no silent fallback" in
 * `docs/engineering/specs/lattice-byo-model.md`). The owner picks the device, and that choice both
 * becomes the saved device and sends the work again as a new run. The earlier run stays in the
 * history, canceled if it was still waiting for its device.
 */
import { agentDelegation, athenaAssignment, db, sessionActivity } from '@docket/db';
import type { AthenaDeviceFailureOut } from '@docket/athena/agent-contract';
import { and, asc, eq } from 'drizzle-orm';
import type { z } from 'zod';

import {
  resolveAssignmentAccess,
  startAssignmentRun,
  type AthenaAssignmentRow,
} from '../../agent/assignments';
import {
  cancelLatticeDelegation,
  type LatticeDelegationDependencies,
} from '../../agent/lattice-delegations';
import { deviceFailureReason, isWaitingForDevice } from '../../agent/lattice-delegations/device';
import { latticeDelegationDependencies } from '../../agent/lattice-delegation-runtime';
import { ConflictError, NotFoundError } from '../../error';
import type { SessionRow } from '../agent-session-helpers';
import { loadLatticeConnection, pointAtLatticeDevice } from '../lattice-connection';

import { loadOwnedSession } from './shared';

type DelegationRow = typeof agentDelegation.$inferSelect;

/** A held-up run, the assignment it belonged to, and why its device did not do the work. */
interface HeldUpRun {
  readonly delegation: DelegationRow;
  readonly assignment: AthenaAssignmentRow;
  readonly failure: z.input<typeof AthenaDeviceFailureOut>;
}

/** Load the device failure behind a session, or `null` when its device was not the problem. */
async function heldUpRunFor(session: SessionRow): Promise<HeldUpRun | null> {
  if (session.executionSurface !== 'lattice') return null;
  if (session.status !== 'failed' && session.status !== 'pending') return null;
  const [row] = await db
    .select({ delegation: agentDelegation, assignment: athenaAssignment })
    .from(agentDelegation)
    .innerJoin(
      athenaAssignment,
      and(
        eq(athenaAssignment.id, agentDelegation.assignmentId),
        eq(athenaAssignment.ownerUserId, agentDelegation.ownerUserId),
      ),
    )
    .where(eq(agentDelegation.sessionId, session.id))
    .limit(1);
  if (!row) return null;
  const { delegation, assignment } = row;
  const waiting = isWaitingForDevice(delegation);
  const reason = waiting ? 'offline' : deviceFailureReason(delegation.failureCode);
  // Unsettled work can carry the code of a failed attempt that Docket is still retrying.
  if (!reason || (session.status === 'pending' && !waiting)) return null;
  return {
    delegation,
    assignment,
    failure: {
      reason,
      deviceName: delegation.runtimeName,
      waiting,
      // A later run took over the assignment, or the owner paused or finished it.
      canResend: assignment.activeSessionId === session.id && assignment.status === 'active',
    },
  };
}

/**
 * Say why a session's device has not done its work, for the session's detail.
 *
 * @param session - The owner-matched session.
 * @returns the failure, or `null` when no device is holding the work up.
 */
export async function deviceFailureFor(
  session: SessionRow,
): Promise<z.input<typeof AthenaDeviceFailureOut> | null> {
  return (await heldUpRunFor(session))?.failure ?? null;
}

/** The instruction the earlier run was given, which the new run repeats. */
async function originalPrompt(sessionId: string): Promise<string | null> {
  const [opening] = await db
    .select({ body: sessionActivity.body })
    .from(sessionActivity)
    .where(and(eq(sessionActivity.sessionId, sessionId), eq(sessionActivity.type, 'response')))
    .orderBy(asc(sessionActivity.createdAt), asc(sessionActivity.id))
    .limit(1);
  return typeof opening?.body.text === 'string' ? opening.body.text : null;
}

/** Which work to send again, and where. */
export interface ResendInput {
  readonly ownerUserId: string;
  readonly sessionId: string;
  readonly deviceId: string;
}

/**
 * Save the owner's chosen device and send held-up work to it as a new run.
 *
 * @param input - The owner, the held-up session, and the device they picked.
 * @param deps - The relay boundary (tests pass fakes).
 * @returns the new run's session id.
 * @throws {NotFoundError} When the session is not the owner's, or they can no longer reach the work.
 * @throws {ConflictError} When no device is holding the work up, or it was already sent again.
 * @throws {LatticeUnavailableError} When the chosen device cannot take work now.
 */
export async function resendOnDevice(
  input: ResendInput,
  deps: LatticeDelegationDependencies = latticeDelegationDependencies,
): Promise<string> {
  const { ownerUserId, sessionId, deviceId } = input;
  const heldUp = await heldUpRunFor(await loadOwnedSession(ownerUserId, sessionId));
  if (!heldUp?.failure.canResend) {
    throw new ConflictError('This work cannot be sent again');
  }
  const { assignment, failure } = heldUp;
  const access = await resolveAssignmentAccess(assignment);
  const connection = await loadLatticeConnection(ownerUserId);
  if (!access || !connection) throw new NotFoundError('Work not found');
  await pointAtLatticeDevice(connection, deviceId, true, true);
  // Work still waiting would otherwise also start on the first device when it comes back.
  if (failure.waiting) await cancelLatticeDelegation(ownerUserId, sessionId, new Date(), deps);
  return startAssignmentRun(
    assignment,
    access.actorId,
    (await originalPrompt(sessionId)) ?? assignment.objective,
    // One resend per earlier run, however many times the button is pressed.
    `athena-resend:${sessionId}`,
    deps,
  );
}
