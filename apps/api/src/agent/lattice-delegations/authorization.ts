/**
 * Owner authorization checks and relay error classification for Lattice delegations.
 *
 * @module
 */
import { canActor } from '@docket/authz';
import { actor, athenaAssignment, db, latticeConnection } from '@docket/db';
import { LatticeUnavailableError } from '@docket/integrations';
import { RelayControllerError } from '@lovelace-ai/lattice-relay-client';
import { and, eq, isNotNull, isNull } from 'drizzle-orm';

import type { DelegationAuthorization, DelegationRow, LatticeDbHandle } from './types';

/** Map an integration availability error to a stable delegation failure code when terminal. */
export function authorizationFailureCode(cause: unknown): 'oauth_invalid' | 'scope_missing' | null {
  if (!(cause instanceof LatticeUnavailableError)) return null;
  if (cause.reason === 'insufficient_scopes') return 'scope_missing';
  if (cause.reason === 'not_connected' || cause.reason === 'authorization_expired') {
    return 'oauth_invalid';
  }
  return null;
}

/** Map an HTTP relay controller error to a terminal delegation failure code for the active phase. */
export function relayTerminalFailureCode(
  cause: unknown,
  phase: 'submit' | 'poll' | 'cancel',
): 'oauth_invalid' | 'scope_missing' | 'submission_rejected' | 'unknown_work' | null {
  if (!(cause instanceof RelayControllerError)) return null;
  if (cause.status === 401) return 'oauth_invalid';
  if (cause.status === 403) return 'scope_missing';
  if (phase !== 'submit' && cause.status === 404) return 'unknown_work';
  if (
    phase === 'submit' &&
    (cause.status === 400 || cause.status === 404 || cause.status === 409)
  ) {
    return 'submission_rejected';
  }
  return null;
}

/** Re-verify that the delegation owner still has contribute access and an enabled matching connection. */
export async function authorizeDelegation(
  row: DelegationRow,
  handle: LatticeDbHandle = db,
): Promise<DelegationAuthorization> {
  const [assignment] = await handle
    .select()
    .from(athenaAssignment)
    .where(
      and(
        eq(athenaAssignment.id, row.assignmentId),
        eq(athenaAssignment.ownerUserId, row.ownerUserId),
        eq(athenaAssignment.organizationId, row.organizationId),
      ),
    )
    .limit(1);
  /* v8 ignore next -- @preserve defensive: the assignment foreign key cascades to this row */
  if (!assignment) return { authorized: false, failureCode: 'access_lost' };

  const [ownerActor] = await handle
    .select({ id: actor.id })
    .from(actor)
    .where(
      and(
        eq(actor.userId, row.ownerUserId),
        eq(actor.organizationId, row.organizationId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    )
    .limit(1);
  if (!ownerActor) return { authorized: false, failureCode: 'access_lost' };

  const authorized = (
    await canActor(
      ownerActor.id,
      'contribute',
      { kind: assignment.entityType, id: assignment.entityId, orgId: assignment.organizationId },
      handle,
    )
  ).allow;
  if (!authorized) return { authorized: false, failureCode: 'access_lost' };

  const [connection] = await handle
    .select()
    .from(latticeConnection)
    .where(
      and(
        eq(latticeConnection.id, row.connectionId),
        eq(latticeConnection.ownerUserId, row.ownerUserId),
        eq(latticeConnection.status, 'connected'),
        eq(latticeConnection.enabled, true),
        isNotNull(latticeConnection.accountId),
        eq(latticeConnection.deviceId, row.runtimeId),
      ),
    )
    .limit(1);
  if (!connection?.accountId) return { authorized: false, failureCode: 'oauth_invalid' };

  return {
    authorized: true,
    context: { assignment, connection },
  };
}
