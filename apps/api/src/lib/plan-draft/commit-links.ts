import {
  initiativeHierarchyLink,
  initiativeProgram,
  initiativeProject,
  organization,
  projectDependency,
  taskDependency,
  taskRelatedTask,
} from '@docket/db';
import type { PlanDocument, PlanNode } from '@docket/work/plan-draft-contract';
import { and, eq } from 'drizzle-orm';
import type { RecordedChange } from '../../mcp/change-set';
import { initiativeParentChange } from '../../mcp/change-set-hierarchy';
import { actorInitiativeAccess } from '../../mcp/link-containers';
import { validateInitiativeHierarchyChange } from '../../routes/initiative-hierarchy';
import { relatedTaskPair } from '../../routes/task-related-replace';
import type { TemplateTransaction } from '../templates/persistence';
import type { Placed } from '../organize/place';
import type { PreparedPlacementForest } from '../organize/forest-types';
import { requireForestReference } from '../organize/forest-matching';
import type { ForestDependency } from '../organize/forest-dependencies';

/** Authorized relationships staged before a plan writes any work or association. */
export type PreparedPlanLink =
  | {
      readonly kind:
        | 'project_contributes_to'
        | 'program_contributes_to'
        | 'project_blocks'
        | 'blocks'
        | 'related_task';
      readonly from: string;
      readonly to: string;
    }
  | {
      readonly kind: 'nested_under';
      readonly from: string;
      readonly to: string;
    };
/** Confirmed and prospective plan identities consumed by read-first relation preparation. */
export interface PlanLinkContext {
  readonly tx: TemplateTransaction;
  readonly orgId: string;
  readonly actorId?: string;
  readonly document: PlanDocument;
  readonly byRef: ReadonlyMap<string, PlanNode>;
  readonly placedByRef: ReadonlyMap<string, Placed>;
}

function realId(context: PlanLinkContext, ref: string): string | null {
  return context.placedByRef.get(ref)?.id ?? context.byRef.get(ref)?.objectId ?? null;
}

function endpointKinds(link: PreparedPlanLink) {
  switch (link.kind) {
    case 'blocks':
    case 'related_task':
      return ['task', 'task'] as const;
    case 'project_blocks':
      return ['project', 'project'] as const;
    case 'project_contributes_to':
      return ['project', 'initiative'] as const;
    case 'program_contributes_to':
      return ['program', 'initiative'] as const;
    case 'nested_under':
      return ['initiative', 'initiative'] as const;
  }
}

/** Resolve and authorize every accepted-plan association before any physical insertion. */
export async function preparePlanLinks(
  context: PlanLinkContext,
  forest: PreparedPlacementForest,
): Promise<PreparedPlanLink[]> {
  const links = [...initiativeLinks(context), ...edgeLinks(context)];
  const unique = [...new Map(links.map((link) => [JSON.stringify(link), link])).values()];
  for (const link of unique) {
    const [fromKind, toKind] = endpointKinds(link);
    for (const [kind, id] of [
      [fromKind, link.from],
      [toKind, link.to],
    ] as const) {
      await requireForestReference(
        context.tx,
        forest,
        { organizationId: context.orgId, kind, id },
        'contribute',
      );
    }
  }
  return unique;
}

function initiativeLinks(context: PlanLinkContext): PreparedPlanLink[] {
  return context.document.nodes.flatMap((node) => {
    if (
      (node.kind !== 'project' && node.kind !== 'program') ||
      !context.placedByRef.has(node.ref)
    ) {
      return [];
    }
    const subjectId = context.placedByRef.get(node.ref)?.id;
    if (!subjectId) return [];
    const ids = [
      ...node.initiativeIds,
      ...node.initiativeRefs.flatMap((ref) => {
        const id = realId(context, ref);
        return id ? [id] : [];
      }),
    ];
    const kind =
      node.kind === 'project'
        ? ('project_contributes_to' as const)
        : ('program_contributes_to' as const);
    return ids.map((to) => ({ kind, from: subjectId, to }));
  });
}

function edgeLinkFor(
  context: PlanLinkContext,
  edge: PlanDocument['edges'][number],
): PreparedPlanLink | null {
  if (!context.placedByRef.has(edge.fromRef) && !context.placedByRef.has(edge.toRef)) return null;
  const from = realId(context, edge.fromRef);
  const to = realId(context, edge.toRef);
  if (!from || !to || from === to) return null;
  if (edge.kind === 'relates_to') {
    const pair = relatedTaskPair(from, to);
    return { kind: 'related_task', from: pair.taskId, to: pair.relatedTaskId };
  }
  if (edge.kind === 'nested_under') return { kind: 'nested_under', from, to };
  const nodeKind = context.byRef.get(edge.fromRef)?.kind;
  if (nodeKind === 'task' || nodeKind === 'project') {
    return { kind: nodeKind === 'task' ? 'blocks' : 'project_blocks', from, to };
  }
  return null;
}

function edgeLinks(context: PlanLinkContext): PreparedPlanLink[] {
  return context.document.edges
    .map((edge) => edgeLinkFor(context, edge))
    .filter((link): link is PreparedPlanLink => link !== null);
}

/** Project staged relationships onto the forest's combined prewrite dependency graph. */
export function planLinkDependencies(links: readonly PreparedPlanLink[]): ForestDependency[] {
  return links.flatMap((link) =>
    link.kind === 'blocks' || link.kind === 'project_blocks'
      ? [
          {
            kind: link.kind === 'blocks' ? ('task' as const) : ('project' as const),
            from: link.from,
            to: link.to,
          },
        ]
      : [],
  );
}

/** Apply already-authorized links after all work exists, recording only relationships newly added. */
export async function applyPlanLinks(
  tx: TemplateTransaction,
  orgId: string,
  links: readonly PreparedPlanLink[],
  actorId?: string,
): Promise<RecordedChange[]> {
  const changes: RecordedChange[] = [];
  for (const link of links) {
    if (link.kind === 'nested_under') {
      const change = await insertHierarchyLink(tx, orgId, link.from, link.to, actorId);
      if (change) changes.push(change);
      continue;
    }
    if (await insertLink(tx, orgId, link)) changes.push({ ...link, linked: true });
  }
  return changes;
}

async function insertHierarchyLink(
  tx: TemplateTransaction,
  orgId: string,
  childId: string,
  parentId: string,
  actorId?: string,
): Promise<RecordedChange | null> {
  if (!actorId) return null;
  await tx
    .select({ id: organization.id })
    .from(organization)
    .where(eq(organization.id, orgId))
    .for('update');
  const [current] = await tx
    .select()
    .from(initiativeHierarchyLink)
    .where(
      and(
        eq(initiativeHierarchyLink.contextOrganizationId, orgId),
        eq(initiativeHierarchyLink.childInitiativeId, childId),
      ),
    )
    .limit(1);
  const before = current?.parentInitiativeId ?? null;
  if (before === parentId) return null;
  await validateInitiativeHierarchyChange(
    {
      contextOrganizationId: orgId,
      parentInitiativeId: parentId,
      childInitiativeId: childId,
      access: actorInitiativeAccess(actorId),
      ...(current ? { excludeLinkId: current.id } : {}),
    },
    tx,
  );
  if (current) {
    await tx
      .update(initiativeHierarchyLink)
      .set({ parentInitiativeId: parentId })
      .where(eq(initiativeHierarchyLink.id, current.id));
  } else {
    await tx.insert(initiativeHierarchyLink).values({
      contextOrganizationId: orgId,
      parentInitiativeId: parentId,
      childInitiativeId: childId,
      createdBy: actorId,
    });
  }
  return initiativeParentChange(childId, before, parentId);
}

async function insertLink(
  tx: TemplateTransaction,
  orgId: string,
  link: Exclude<PreparedPlanLink, { kind: 'nested_under' }>,
): Promise<boolean> {
  switch (link.kind) {
    case 'project_contributes_to':
      return (
        (
          await tx
            .insert(initiativeProject)
            .values({ organizationId: orgId, initiativeId: link.to, projectId: link.from })
            .onConflictDoNothing()
            .returning({ id: initiativeProject.projectId })
        ).length > 0
      );
    case 'program_contributes_to':
      return (
        (
          await tx
            .insert(initiativeProgram)
            .values({ organizationId: orgId, initiativeId: link.to, programId: link.from })
            .onConflictDoNothing()
            .returning({ id: initiativeProgram.programId })
        ).length > 0
      );
    case 'project_blocks':
      return (
        (
          await tx
            .insert(projectDependency)
            .values({
              organizationId: orgId,
              blockingProjectId: link.from,
              blockedProjectId: link.to,
            })
            .onConflictDoNothing()
            .returning({ id: projectDependency.blockedProjectId })
        ).length > 0
      );
    case 'blocks':
      return (
        (
          await tx
            .insert(taskDependency)
            .values({ organizationId: orgId, blockingTaskId: link.from, blockedTaskId: link.to })
            .onConflictDoNothing()
            .returning({ id: taskDependency.blockedTaskId })
        ).length > 0
      );
    case 'related_task':
      return (
        (
          await tx
            .insert(taskRelatedTask)
            .values({ organizationId: orgId, taskId: link.from, relatedTaskId: link.to })
            .onConflictDoNothing()
            .returning({ id: taskRelatedTask.taskId })
        ).length > 0
      );
  }
}
