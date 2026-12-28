/** Hydrate confirmed plan nodes from their live workspace records. */
import {
  db,
  initiative,
  milestone,
  type planDraft,
  program,
  project,
  task,
  workStatus,
} from '@docket/db';
import type {
  PlanDraftOut,
  PlanNodeKind,
  PlanObjectSnapshot,
} from '@docket/work/plan-draft-contract';
import { inArray } from 'drizzle-orm';

import { visiblePlan } from './visibility';

type PlanDraftRow = typeof planDraft.$inferSelect;

interface SnapshotRow {
  readonly id: string;
  readonly name: string;
  readonly statusId: string | null;
  readonly health: PlanObjectSnapshot['health'];
  readonly archived: boolean;
  readonly projectId?: string | null;
}

const HREF_SEGMENT: Readonly<Record<PlanNodeKind, string>> = {
  initiative: 'initiatives',
  program: 'programs',
  project: 'projects',
  milestone: 'milestones',
  task: 'tasks',
};

async function snapshotRows(kind: PlanNodeKind, ids: readonly string[]): Promise<SnapshotRow[]> {
  if (ids.length === 0) return [];
  switch (kind) {
    case 'initiative': {
      const rows = await db
        .select({
          id: initiative.id,
          name: initiative.name,
          statusId: initiative.statusId,
          health: initiative.health,
          archivedAt: initiative.archivedAt,
        })
        .from(initiative)
        .where(inArray(initiative.id, [...ids]));
      return rows.map((row) => ({ ...row, archived: row.archivedAt !== null }));
    }
    case 'program': {
      const rows = await db
        .select({
          id: program.id,
          name: program.name,
          statusId: program.statusId,
          health: program.health,
          archivedAt: program.archivedAt,
        })
        .from(program)
        .where(inArray(program.id, [...ids]));
      return rows.map((row) => ({ ...row, archived: row.archivedAt !== null }));
    }
    case 'project': {
      const rows = await db
        .select({
          id: project.id,
          name: project.name,
          statusId: project.statusId,
          health: project.health,
          archivedAt: project.archivedAt,
        })
        .from(project)
        .where(inArray(project.id, [...ids]));
      return rows.map((row) => ({ ...row, archived: row.archivedAt !== null }));
    }
    case 'milestone': {
      const rows = await db
        .select({ id: milestone.id, name: milestone.name, projectId: milestone.projectId })
        .from(milestone)
        .where(inArray(milestone.id, [...ids]));
      return rows.map((row) => ({ ...row, statusId: null, health: null, archived: false }));
    }
    case 'task': {
      const rows = await db
        .select({
          id: task.id,
          name: task.title,
          statusId: task.statusId,
          archivedAt: task.archivedAt,
        })
        .from(task)
        .where(inArray(task.id, [...ids]));
      return rows.map((row) => ({ ...row, health: null, archived: row.archivedAt !== null }));
    }
  }
}

async function loadSnapshotsByKind(
  confirmed: readonly { kind: PlanNodeKind; objectId: string | null }[],
): Promise<Map<string, SnapshotRow>> {
  const byKind = new Map<PlanNodeKind, string[]>();
  for (const node of confirmed) {
    const list = byKind.get(node.kind) ?? [];
    list.push(node.objectId ?? '');
    byKind.set(node.kind, list);
  }
  const snapshots = new Map<string, SnapshotRow>();
  for (const [kind, ids] of byKind) {
    for (const snapshot of await snapshotRows(kind, ids)) snapshots.set(snapshot.id, snapshot);
  }
  return snapshots;
}

async function loadStatusNames(
  snapshots: ReadonlyMap<string, SnapshotRow>,
): Promise<Map<string, string>> {
  const statusIds = [...snapshots.values()]
    .map((snapshot) => snapshot.statusId)
    .filter((id): id is string => id !== null);
  if (statusIds.length === 0) return new Map();
  const rows = await db
    .select({ id: workStatus.id, name: workStatus.name })
    .from(workStatus)
    .where(inArray(workStatus.id, statusIds));
  return new Map(rows.map((status) => [status.id, status.name]));
}

function snapshotHref(orgId: string, kind: PlanNodeKind, snapshot: SnapshotRow): string {
  if (kind === 'milestone' && snapshot.projectId) {
    return `/orgs/${orgId}/projects/${snapshot.projectId}`;
  }
  return `/orgs/${orgId}/${HREF_SEGMENT[kind]}/${snapshot.id}`;
}

/** The plan as the API returns it, with every confirmed node hydrated from its real record. */
export async function presentPlan(row: PlanDraftRow): Promise<PlanDraftOut> {
  const projection = await visiblePlan(row);
  const snapshots = await loadSnapshotsByKind(projection.confirmed);
  const statusNames = await loadStatusNames(snapshots);
  const objects: Record<string, PlanObjectSnapshot> = {};
  for (const node of projection.confirmed) {
    const snapshot = node.objectId === null ? undefined : snapshots.get(node.objectId);
    if (!snapshot) continue;
    objects[node.ref] = {
      name: snapshot.name,
      statusName: snapshot.statusId === null ? null : (statusNames.get(snapshot.statusId) ?? null),
      health: snapshot.health,
      href: snapshotHref(row.organizationId, node.kind, snapshot),
      archived: snapshot.archived,
    };
  }
  return {
    id: row.id,
    organizationId: row.organizationId,
    sessionId: row.sessionId,
    rootInitiativeId: row.rootInitiativeId,
    title: row.title,
    status: row.status,
    revision: row.revision,
    document: projection.document,
    objects,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  } as PlanDraftOut;
}
