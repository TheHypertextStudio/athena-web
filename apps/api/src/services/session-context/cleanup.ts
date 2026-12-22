/** `@docket/api` — delete the context of work that has ended, with its files. */
import { agentSession, db, sessionContextItem, workClaim } from '@docket/db';
import { and, eq, inArray, isNotNull, isNull, lt, or } from 'drizzle-orm';

import {
  enqueueBlobCleanup,
  processAttachmentBlobCleanup,
} from '../../content/deliverable-blob-cleanup';
import { CLAIM_IDLE_MS } from '../work-queue';
import { SETTLED_SESSION_STATUSES } from './access';

/** The most items one sweep deletes; the rest wait for the next tick. */
const SWEEP_LIMIT = 500;
/** Cleanup records name a workspace; Athena's private work may have none. */
const NO_WORKSPACE = 'personal';

/**
 * Delete items and their files.
 *
 * @remarks
 * The rows go first, in one transaction that records which files to delete. A storage failure
 * leaves those records to be retried, so a file can never outlive its item unnoticed.
 *
 * @param itemIds - The items to delete.
 * @returns how many existed.
 */
export async function deleteContextItems(itemIds: readonly string[]): Promise<number> {
  if (itemIds.length === 0) return 0;
  const deleted = await db.transaction(async (tx) => {
    const rows = await tx
      .delete(sessionContextItem)
      .where(inArray(sessionContextItem.id, [...itemIds]))
      .returning({
        organizationId: sessionContextItem.organizationId,
        blobKey: sessionContextItem.blobKey,
      });
    for (const row of rows) {
      if (row.blobKey !== null) {
        await enqueueBlobCleanup(tx, row.organizationId ?? NO_WORKSPACE, row.blobKey);
      }
    }
    return rows;
  });
  if (deleted.some((row) => row.blobKey !== null)) await processAttachmentBlobCleanup();
  return deleted.length;
}

/** The outcome of one sweep tick. */
export interface SessionContextSweepResult {
  /** Items deleted because their work ended or no longer exists. */
  readonly deleted: number;
}

/**
 * Delete context whose work has ended.
 *
 * @param now - The current instant, which decides whether an idle claim has lapsed.
 */
export async function sweepSessionContext(now: Date): Promise<SessionContextSweepResult> {
  const ended = await db
    .select({ id: sessionContextItem.id })
    .from(sessionContextItem)
    .leftJoin(agentSession, eq(agentSession.id, sessionContextItem.sessionId))
    .leftJoin(workClaim, eq(workClaim.id, sessionContextItem.claimId))
    .where(
      or(
        and(isNull(sessionContextItem.sessionId), isNull(sessionContextItem.claimId)),
        inArray(agentSession.status, [...SETTLED_SESSION_STATUSES]),
        isNotNull(workClaim.releasedAt),
        lt(workClaim.lastActivityAt, new Date(now.getTime() - CLAIM_IDLE_MS)),
      ),
    )
    .limit(SWEEP_LIMIT);
  return { deleted: await deleteContextItems(ended.map((row) => row.id)) };
}
