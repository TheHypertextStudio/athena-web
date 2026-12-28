/**
 * `@docket/api` — project a plan node onto the organize item shape.
 */
import type { PlanNode } from '@docket/work/plan-draft-contract';

import type { OrganizeItem } from '../organize/place';

function existingParentRefs(
  node: PlanNode,
  byRef: ReadonlyMap<string, PlanNode>,
  closure: ReadonlySet<string>,
): Pick<OrganizeItem, 'parent' | 'project' | 'program' | 'initiative' | 'milestone'> {
  if (node.parentRef === null) return {};
  if (closure.has(node.parentRef)) return { parent: node.parentRef };
  const parent = byRef.get(node.parentRef);
  const objectId = parent?.objectId ?? null;
  if (!parent || objectId === null) return {};
  switch (parent.kind) {
    case 'project':
      return { project: objectId };
    case 'program':
      return { program: objectId };
    case 'initiative':
      return { initiative: objectId };
    case 'milestone':
      return { milestone: objectId };
    case 'task':
      return {};
  }
}

function nodeMilestoneId(
  fields: PlanNode['fields'],
  byRef: ReadonlyMap<string, PlanNode>,
  closure: ReadonlySet<string>,
): string | undefined {
  if (fields.milestoneId) return fields.milestoneId;
  if (!fields.milestoneRef) return undefined;
  const milestoneNode = byRef.get(fields.milestoneRef);
  return milestoneNode && !closure.has(milestoneNode.ref)
    ? (milestoneNode.objectId ?? undefined)
    : undefined;
}

function nodePeopleFields(fields: PlanNode['fields']): Partial<OrganizeItem> {
  return {
    ...(fields.assigneeId ? { assignee: fields.assigneeId } : {}),
    ...(fields.delegateId ? { delegate: fields.delegateId } : {}),
    ...(fields.ownerId ? { owner: fields.ownerId } : {}),
    ...(fields.leadId ? { lead: fields.leadId } : {}),
    ...(fields.leadTeamId ? { leadTeam: fields.leadTeamId } : {}),
    ...(fields.teamId ? { team: fields.teamId } : {}),
    ...(fields.cycleId ? { cycle: fields.cycleId } : {}),
  };
}

function nodeScheduleFields(fields: PlanNode['fields']): Partial<OrganizeItem> {
  return {
    ...(fields.startDate ? { startDate: fields.startDate } : {}),
    ...(fields.startDateResolution !== undefined
      ? { startDateResolution: fields.startDateResolution }
      : {}),
    ...(fields.dueDate ? { dueDate: fields.dueDate } : {}),
    ...(fields.targetDate ? { targetDate: fields.targetDate } : {}),
    ...(fields.targetDateResolution !== undefined
      ? { targetDateResolution: fields.targetDateResolution }
      : {}),
    ...(fields.estimate !== undefined && fields.estimate !== null
      ? { estimate: fields.estimate }
      : {}),
    ...(fields.estimateMinutes !== undefined ? { estimateMinutes: fields.estimateMinutes } : {}),
  };
}

/** Project a plan node onto the organize item shape the placement walk understands. */
export function toOrganizeItem(
  node: PlanNode,
  byRef: ReadonlyMap<string, PlanNode>,
  closure: ReadonlySet<string>,
): OrganizeItem {
  const { fields } = node;
  const milestone = nodeMilestoneId(fields, byRef, closure);
  return {
    ref: node.ref,
    kind: node.kind,
    title: fields.title,
    summary: fields.summary,
    description: fields.description,
    health: fields.health,
    visibility: fields.visibility,
    updateCadence: fields.updateCadence,
    goal: fields.goal,
    labelIds: fields.labelIds,
    template: node.templateId ?? undefined,
    workTypeVersionId: node.workTypeVersionId,
    status: node.kind === 'task' ? undefined : fields.status,
    ...existingParentRefs(node, byRef, closure),
    ...(milestone ? { milestone } : {}),
    ...(fields.priority !== undefined ? { priority: fields.priority } : {}),
    ...(node.kind === 'task' && fields.status !== undefined ? { state: fields.status } : {}),
    ...nodePeopleFields(fields),
    ...nodeScheduleFields(fields),
  };
}
