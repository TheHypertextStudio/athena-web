/**
 * `@docket/api` — Tasks agents hold from the work queue, for Hub Working now.
 *
 * @remarks
 * An agent that takes work through `next_work` runs in its own client, so Docket has a claim for it
 * and no session. Without these, Working now would leave out Claude Code and every other outside
 * agent. A claim idle past {@link CLAIM_IDLE_MS} is already back in the pool even when no sweep has
 * released its row yet.
 */
import { actor, db, workClaim } from '@docket/db';
import { and, desc, eq, gte, inArray, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubClaimedWorkOut } from '../contracts/hub-decisions';
import { CLAIM_IDLE_MS } from '../services/work-queue';
import { loadVisibleTasks, type CallerScope } from './hub-decisions';

/**
 * Live claims on Tasks the caller can see.
 *
 * @param callers - The caller's active memberships.
 * @param limit - The most claims to return.
 * @param now - The current instant.
 * @returns one item per claim, most recently active first.
 */
export async function claimedWorkFor(
  callers: CallerScope['callers'],
  limit: number,
  now: Date = new Date(),
): Promise<z.input<typeof HubClaimedWorkOut>[]> {
  const orgIds = [...new Set(callers.map((caller) => caller.organizationId))];
  if (orgIds.length === 0) return [];
  const rows = await db
    .select({
      claimId: workClaim.id,
      taskId: workClaim.taskId,
      clientName: workClaim.clientName,
      claimedAt: workClaim.claimedAt,
      lastActivityAt: workClaim.lastActivityAt,
      claimantActorId: actor.id,
      claimantName: actor.displayName,
    })
    .from(workClaim)
    .innerJoin(actor, eq(actor.id, workClaim.claimantActorId))
    .where(
      and(
        inArray(workClaim.organizationId, orgIds),
        isNull(workClaim.releasedAt),
        gte(workClaim.lastActivityAt, new Date(now.getTime() - CLAIM_IDLE_MS)),
      ),
    )
    .orderBy(desc(workClaim.lastActivityAt), workClaim.id);
  const tasks = await loadVisibleTasks(rows, callers);
  return rows
    .flatMap((row) => {
      const task = tasks.get(row.taskId);
      if (!task) return [];
      return [
        {
          claimId: row.claimId,
          organizationId: task.organizationId,
          agent: {
            actorId: row.claimantActorId,
            name: row.clientName ?? row.claimantName,
            spawnLabel: null,
          },
          task,
          claimedAt: row.claimedAt.toISOString(),
          lastActivityAt: row.lastActivityAt.toISOString(),
        },
      ];
    })
    .slice(0, limit);
}
