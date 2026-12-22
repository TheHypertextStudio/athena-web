/** `@docket/api` — the next claimed task, together with the context people added to that work. */
import { and, desc, eq, gte, isNull } from 'drizzle-orm';
import { db, workClaim } from '@docket/db';

import type { NextWorkWithContext } from '../../contracts/claimed-work';
import { NotFoundError } from '../../error';
import { CLAIM_IDLE_MS, type Claimant, nextWork, type NextWorkInput } from '../work-queue';
import type { ContextCaller } from './access';
import { readSessionContext } from './items';

/**
 * Claim the next task, or renew the held claim, and read its context.
 *
 * @param caller - The person or agent the claim belongs to.
 * @param input - The claimant and its capabilities.
 */
export async function nextWorkWithContext(
  caller: ContextCaller,
  input: NextWorkInput,
): Promise<NextWorkWithContext> {
  const { work, needDescription } = await nextWork(input);
  if (!work) return { work: null, needDescription };
  const { items } = await readSessionContext(caller, { kind: 'claim', id: work.claimId });
  return { work: { ...work, context: items }, needDescription };
}

/**
 * The claim an agent is working under right now.
 *
 * @throws {NotFoundError} When this agent session holds no live claim.
 */
export async function liveClaimId(claimant: Claimant, now: Date = new Date()): Promise<string> {
  const { clientId, sessionKey } = claimant;
  const [claim] = await db
    .select({ id: workClaim.id })
    .from(workClaim)
    .where(
      and(
        eq(workClaim.organizationId, claimant.organizationId),
        eq(workClaim.claimantActorId, claimant.actorId),
        clientId === null ? isNull(workClaim.clientId) : eq(workClaim.clientId, clientId),
        sessionKey === null ? isNull(workClaim.sessionKey) : eq(workClaim.sessionKey, sessionKey),
        isNull(workClaim.releasedAt),
        gte(workClaim.lastActivityAt, new Date(now.getTime() - CLAIM_IDLE_MS)),
      ),
    )
    .orderBy(desc(workClaim.lastActivityAt))
    .limit(1);
  if (!claim) throw new NotFoundError('No claimed work. Call next_work first.');
  return claim.id;
}
