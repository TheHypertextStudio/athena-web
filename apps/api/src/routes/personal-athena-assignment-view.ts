/** Owner-facing projections of Athena assignments and the triggers that start them again. */
import { AthenaTriggerOut, type AthenaAssignmentOut } from '@docket/athena/athena-contract';
import { agentSession, athenaTrigger, db } from '@docket/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import type { z } from 'zod';

import type { AthenaAssignmentRow, AthenaTriggerRow } from '../agent/assignments';
import { NotFoundError } from '../error';
import { resolveAthenaDisplays } from './me-athena-context';
import { queueState } from './me-athena/shared';

type AssignmentOut = z.input<typeof AthenaAssignmentOut>;

/** Serialize one assignment-scoped trigger. */
export function toTriggerOut(row: AthenaTriggerRow): z.input<typeof AthenaTriggerOut> {
  return {
    id: row.id,
    assignmentId: row.assignmentId,
    type: row.type,
    eventKinds: AthenaTriggerOut.shape.eventKinds.parse(row.eventKinds),
    scheduleMinutes: row.scheduleMinutes,
    cooldownMinutes: row.cooldownMinutes,
    enabled: row.enabled,
    lastTriggeredAt: row.lastTriggeredAt?.toISOString() ?? null,
    nextRunAt: row.nextRunAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * The status an owner sees.
 *
 * @remarks
 * Nothing writes `completed` when a run ends, so a stored `active` alone cannot tell work under way
 * from work that finished months ago. Deriving it from the run and the triggers keeps it right for
 * every existing row and leaves the runner with one less thing to update.
 */
function ownerStatus(
  row: AthenaAssignmentRow,
  runOpen: boolean,
  triggers: readonly AthenaTriggerRow[],
): AthenaAssignmentRow['status'] {
  if (row.status !== 'active' || runOpen) return row.status;
  return triggers.some((trigger) => trigger.enabled) ? 'active' : 'completed';
}

/** Which of these sessions have not reached a final state. */
async function openSessionIds(ids: readonly string[]): Promise<ReadonlySet<string>> {
  if (ids.length === 0) return new Set();
  const rows = await db
    .select({ id: agentSession.id, status: agentSession.status })
    .from(agentSession)
    .where(inArray(agentSession.id, [...ids]));
  return new Set(rows.filter((row) => queueState(row.status) !== 'finished').map((row) => row.id));
}

/** Every trigger on these assignments, oldest first. */
async function triggersFor(
  ownerUserId: string,
  assignmentIds: readonly string[],
): Promise<readonly AthenaTriggerRow[]> {
  if (assignmentIds.length === 0) return [];
  return db
    .select()
    .from(athenaTrigger)
    .where(
      and(
        inArray(athenaTrigger.assignmentId, [...assignmentIds]),
        eq(athenaTrigger.ownerUserId, ownerUserId),
      ),
    )
    .orderBy(asc(athenaTrigger.createdAt), asc(athenaTrigger.id));
}

/**
 * Serialize one owner's assignments with the name of the work and their triggers.
 *
 * @param ownerUserId - The authenticated owner; names they can no longer open are withheld.
 * @param rows - Assignments already matched to that owner.
 * @returns one projection per row, in the same order.
 */
export async function assignmentsOut(
  ownerUserId: string,
  rows: readonly AthenaAssignmentRow[],
): Promise<AssignmentOut[]> {
  const [displays, triggers, openRuns] = await Promise.all([
    resolveAthenaDisplays(
      ownerUserId,
      rows.map((row) => ({
        workspaceId: row.organizationId,
        source: { type: row.entityType, id: row.entityId },
      })),
    ),
    triggersFor(
      ownerUserId,
      rows.map((row) => row.id),
    ),
    openSessionIds(rows.flatMap((row) => (row.activeSessionId ? [row.activeSessionId] : []))),
  ]);
  return rows.map((row, index) => {
    const own = triggers.filter((trigger) => trigger.assignmentId === row.id);
    const runOpen = row.activeSessionId !== null && openRuns.has(row.activeSessionId);
    return {
      id: row.id,
      organizationId: row.organizationId,
      entityType: row.entityType,
      entityId: row.entityId,
      entityTitle: displays[index]?.context?.source?.label ?? row.entityType,
      objective: row.objective,
      status: ownerStatus(row, runOpen, own),
      triggers: own.map(toTriggerOut),
      activeSessionId: row.activeSessionId,
      pausedReason: row.pausedReason,
      createdAt: row.createdAt.toISOString(),
      updatedAt: row.updatedAt.toISOString(),
    };
  });
}

/** Serialize one assignment; see {@link assignmentsOut}. */
export async function assignmentOut(
  ownerUserId: string,
  row: AthenaAssignmentRow,
): Promise<AssignmentOut> {
  const [out] = await assignmentsOut(ownerUserId, [row]);
  /* v8 ignore next -- @preserve defensive: one row in is one projection out */
  if (!out) throw new NotFoundError('Assignment not found');
  return out;
}
