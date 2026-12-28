/** Existing relationships among confirmed nodes in a plan document. */
import {
  db,
  initiativeHierarchyLink,
  projectDependency,
  taskDependency,
  taskRelatedTask,
} from '@docket/db';
import type { PlanDocument, PlanEdge } from '@docket/work/plan-draft-contract';
import { and, eq, inArray } from 'drizzle-orm';

function indexConfirmedNodes(document: PlanDocument) {
  const refByKindId = new Map<string, string>();
  const projectIds: string[] = [];
  const taskIds: string[] = [];
  const initiativeIds: string[] = [];
  for (const node of document.nodes) {
    if (node.objectId === null) continue;
    refByKindId.set(`${node.kind}:${node.objectId}`, node.ref);
    if (node.kind === 'project') projectIds.push(node.objectId);
    else if (node.kind === 'task') taskIds.push(node.objectId);
    else if (node.kind === 'initiative') initiativeIds.push(node.objectId);
  }
  return { refByKindId, projectIds, taskIds, initiativeIds };
}

function edgeCollector(document: PlanDocument, refByKindId: ReadonlyMap<string, string>) {
  const have = new Set(document.edges.map((e) => `${e.kind}:${e.fromRef}>${e.toRef}`));
  const edges: PlanEdge[] = [];
  const push = (
    kind: PlanEdge['kind'],
    fromKind: string,
    fromId: string,
    toKind: string,
    toId: string,
  ) => {
    const rawFrom = refByKindId.get(`${fromKind}:${fromId}`);
    const rawTo = refByKindId.get(`${toKind}:${toId}`);
    if (!rawFrom || !rawTo || rawFrom === rawTo) return;
    const [fromRef, toRef] =
      kind === 'relates_to' && rawFrom > rawTo ? [rawTo, rawFrom] : [rawFrom, rawTo];
    const key = `${kind}:${fromRef}>${toRef}`;
    if (have.has(key)) return;
    have.add(key);
    edges.push({ fromRef, toRef, kind });
  };
  return { edges, push };
}

async function queryDependencies(
  orgId: string,
  projectIds: string[],
  taskIds: string[],
  initiativeIds: string[],
) {
  return Promise.all([
    projectIds.length > 0
      ? db
          .select({
            from: projectDependency.blockingProjectId,
            to: projectDependency.blockedProjectId,
          })
          .from(projectDependency)
          .where(
            and(
              eq(projectDependency.organizationId, orgId),
              inArray(projectDependency.blockingProjectId, projectIds),
              inArray(projectDependency.blockedProjectId, projectIds),
            ),
          )
      : Promise.resolve([]),
    taskIds.length > 0
      ? db
          .select({ from: taskDependency.blockingTaskId, to: taskDependency.blockedTaskId })
          .from(taskDependency)
          .where(
            and(
              eq(taskDependency.organizationId, orgId),
              inArray(taskDependency.blockingTaskId, taskIds),
              inArray(taskDependency.blockedTaskId, taskIds),
            ),
          )
      : Promise.resolve([]),
    taskIds.length > 0
      ? db
          .select({ from: taskRelatedTask.taskId, to: taskRelatedTask.relatedTaskId })
          .from(taskRelatedTask)
          .where(
            and(
              eq(taskRelatedTask.organizationId, orgId),
              inArray(taskRelatedTask.taskId, taskIds),
              inArray(taskRelatedTask.relatedTaskId, taskIds),
            ),
          )
      : Promise.resolve([]),
    initiativeIds.length > 1
      ? db
          .select({
            from: initiativeHierarchyLink.childInitiativeId,
            to: initiativeHierarchyLink.parentInitiativeId,
          })
          .from(initiativeHierarchyLink)
          .where(
            and(
              eq(initiativeHierarchyLink.contextOrganizationId, orgId),
              inArray(initiativeHierarchyLink.childInitiativeId, initiativeIds),
              inArray(initiativeHierarchyLink.parentInitiativeId, initiativeIds),
            ),
          )
      : Promise.resolve([]),
  ]);
}

/** Existing relations among confirmed nodes currently in the document. */
export async function existingEdges(orgId: string, document: PlanDocument): Promise<PlanEdge[]> {
  const { refByKindId, projectIds, taskIds, initiativeIds } = indexConfirmedNodes(document);
  const { edges, push } = edgeCollector(document, refByKindId);
  const [projDeps, taskDeps, related, hierarchy] = await queryDependencies(
    orgId,
    projectIds,
    taskIds,
    initiativeIds,
  );
  for (const d of projDeps) push('blocks', 'project', d.from, 'project', d.to);
  for (const d of taskDeps) push('blocks', 'task', d.from, 'task', d.to);
  for (const r of related) push('relates_to', 'task', r.from, 'task', r.to);
  for (const h of hierarchy) push('nested_under', 'initiative', h.from, 'initiative', h.to);
  return edges;
}
