/**
 * `@docket/api` — record resolvers for permission-safe Slack link unfurling.
 *
 * @remarks
 * Every resolver strictly verifies workspace linkage, personal-workspace exclusion, channel
 * binding isolation, and record visibility before returning card metadata.
 */
import {
  attachment,
  cycle,
  initiative,
  milestone,
  organization,
  program,
  project,
  savedView,
  task,
  team,
  type Database,
} from '@docket/db';
import type { VocabularySkin } from '@docket/work/vocabulary';
import { and, eq, isNull } from 'drizzle-orm';

import { loadStatusSets } from '../../lib/work-status';
import {
  formatDateBadge,
  formatHealthLabel,
  lookupActorName,
  lookupNameById,
  lookupStatusName,
  recordIdentifier,
  vocabularyLabel,
  type DocketUnfurlKind,
  type ParsedDocketUrl,
  type ResolvedPublicCard,
  type StatusOption,
  type UnfurlLookupContext,
} from './unfurl-lookup';

export type {
  DocketUnfurlKind,
  ParsedDocketUrl,
  ResolvedPublicCard,
  StatusOption,
  UnfurlLookupContext,
};

async function resolveTaskCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select()
    .from(task)
    .where(
      and(eq(task.id, target.id), eq(task.organizationId, target.orgId), isNull(task.archivedAt)),
    )
    .limit(1);
  if (row?.visibility !== 'public') return null;

  const [statusName, ownerName, statusSets, projectName, teamName] = await Promise.all([
    lookupStatusName(database, row.statusId),
    lookupActorName(database, target.orgId, row.assigneeId),
    loadStatusSets(target.orgId, { entityTypes: ['task'], teamIds: [row.teamId] }, database),
    lookupNameById(database, project, target.orgId, row.projectId),
    lookupNameById(database, team, target.orgId, row.teamId),
  ]);
  const statusOptions = statusSets
    .for('task', row.teamId)
    .slice(0, 10)
    .map((entry) => ({ key: entry.key, name: entry.name }));

  return {
    kind: 'task',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'task'),
    identifier: recordIdentifier('task', row.id),
    title: row.title,
    badge: statusName ?? row.state,
    ownerName,
    targetDate: formatDateBadge(row.dueDate),
    parentContext: projectName ?? teamName,
    statusOptions,
  };
}

async function resolveProjectCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select()
    .from(project)
    .where(
      and(
        eq(project.id, target.id),
        eq(project.organizationId, target.orgId),
        isNull(project.archivedAt),
      ),
    )
    .limit(1);
  if (row?.visibility !== 'public') return null;

  const [statusName, ownerName, programName] = await Promise.all([
    lookupStatusName(database, row.statusId),
    lookupActorName(database, target.orgId, row.leadId),
    lookupNameById(database, program, target.orgId, row.programId),
  ]);

  return {
    kind: 'project',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'project'),
    identifier: recordIdentifier('project', row.id),
    title: row.name,
    badge: formatHealthLabel(row.health) ?? statusName ?? row.status,
    ownerName,
    targetDate: formatDateBadge(row.targetDate),
    parentContext: programName,
  };
}

async function resolveCycleCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select({
      id: cycle.id,
      number: cycle.number,
      name: cycle.name,
      status: cycle.status,
      endsAt: cycle.endsAt,
      teamName: team.name,
    })
    .from(cycle)
    .innerJoin(team, and(eq(team.id, cycle.teamId), eq(team.organizationId, target.orgId)))
    .where(
      and(
        eq(cycle.id, target.id),
        eq(cycle.organizationId, target.orgId),
        isNull(cycle.archivedAt),
      ),
    )
    .limit(1);
  if (!row) return null;

  return {
    kind: 'cycle',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'cycle'),
    identifier: recordIdentifier('cycle', row.id, row.number),
    title: row.name ?? `${vocabularyLabel(skin, 'cycle')} ${String(row.number)}`,
    badge: row.status,
    ownerName: null,
    targetDate: formatDateBadge(row.endsAt),
    parentContext: row.teamName,
  };
}

async function resolveInitiativeCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select()
    .from(initiative)
    .where(
      and(
        eq(initiative.id, target.id),
        eq(initiative.organizationId, target.orgId),
        isNull(initiative.archivedAt),
      ),
    )
    .limit(1);
  if (!row) return null;

  const [statusName, ownerName, teamName] = await Promise.all([
    lookupStatusName(database, row.statusId),
    lookupActorName(database, target.orgId, row.ownerId),
    lookupNameById(database, team, target.orgId, row.leadTeamId),
  ]);

  return {
    kind: 'initiative',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'initiative'),
    identifier: recordIdentifier('initiative', row.id),
    title: row.name,
    badge: formatHealthLabel(row.health) ?? statusName ?? row.status,
    ownerName,
    targetDate: formatDateBadge(row.targetDate),
    parentContext: teamName,
  };
}

async function resolveProgramCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select()
    .from(program)
    .where(
      and(
        eq(program.id, target.id),
        eq(program.organizationId, target.orgId),
        isNull(program.archivedAt),
      ),
    )
    .limit(1);
  if (row?.visibility !== 'public') return null;

  const [statusName, ownerName, teamName] = await Promise.all([
    lookupStatusName(database, row.statusId),
    lookupActorName(database, target.orgId, row.ownerId),
    lookupNameById(database, team, target.orgId, row.teamId),
  ]);

  return {
    kind: 'program',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'program'),
    identifier: recordIdentifier('program', row.id),
    title: row.name,
    badge: formatHealthLabel(row.health) ?? statusName ?? row.status,
    ownerName,
    targetDate: null,
    parentContext: teamName,
  };
}

async function resolveMilestoneCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select({
      id: milestone.id,
      name: milestone.name,
      targetDate: milestone.targetDate,
      projectName: project.name,
      projectVisibility: project.visibility,
    })
    .from(milestone)
    .innerJoin(
      project,
      and(
        eq(project.id, milestone.projectId),
        eq(project.organizationId, target.orgId),
        isNull(project.archivedAt),
      ),
    )
    .where(
      and(
        eq(milestone.id, target.id),
        eq(milestone.organizationId, target.orgId),
        isNull(milestone.archivedAt),
        ...(target.projectId ? [eq(milestone.projectId, target.projectId)] : []),
      ),
    )
    .limit(1);
  if (row?.projectVisibility !== 'public') return null;

  return {
    kind: 'milestone',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'milestone'),
    identifier: recordIdentifier('milestone', row.id),
    title: row.name,
    badge: null,
    ownerName: null,
    targetDate: formatDateBadge(row.targetDate),
    parentContext: row.projectName,
  };
}

async function publicParentTitle(
  subjectType: string,
  subjectId: string,
  orgId: string,
  database: Database,
): Promise<string | null> {
  if (subjectType === 'task') {
    const [row] = await database
      .select({ title: task.title, visibility: task.visibility })
      .from(task)
      .where(and(eq(task.id, subjectId), eq(task.organizationId, orgId), isNull(task.archivedAt)))
      .limit(1);
    return row?.visibility === 'public' ? row.title : null;
  }
  if (subjectType === 'project') {
    const [row] = await database
      .select({ name: project.name, visibility: project.visibility })
      .from(project)
      .where(
        and(
          eq(project.id, subjectId),
          eq(project.organizationId, orgId),
          isNull(project.archivedAt),
        ),
      )
      .limit(1);
    return row?.visibility === 'public' ? row.name : null;
  }
  if (subjectType === 'program') {
    const [row] = await database
      .select({ name: program.name, visibility: program.visibility })
      .from(program)
      .where(
        and(
          eq(program.id, subjectId),
          eq(program.organizationId, orgId),
          isNull(program.archivedAt),
        ),
      )
      .limit(1);
    return row?.visibility === 'public' ? row.name : null;
  }
  return null;
}

async function resolveDeliverableCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select()
    .from(attachment)
    .where(
      and(
        eq(attachment.id, target.id),
        eq(attachment.organizationId, target.orgId),
        isNull(attachment.archivedAt),
      ),
    )
    .limit(1);
  if (!row || row.subjectType === 'draft') return null;
  const parentTitle = await publicParentTitle(
    row.subjectType,
    row.subjectId,
    target.orgId,
    database,
  );
  if (!parentTitle) return null;
  const ownerName = await lookupActorName(database, target.orgId, row.createdBy);

  return {
    kind: 'deliverable',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'deliverable'),
    identifier: recordIdentifier('deliverable', row.id),
    title: row.title,
    badge: row.purpose,
    ownerName,
    targetDate: null,
    parentContext: parentTitle,
  };
}

async function resolveViewCard(
  target: ParsedDocketUrl,
  skin: VocabularySkin,
  database: Database,
): Promise<ResolvedPublicCard | null> {
  const [row] = await database
    .select()
    .from(savedView)
    .where(
      and(
        eq(savedView.id, target.id),
        eq(savedView.organizationId, target.orgId),
        isNull(savedView.archivedAt),
      ),
    )
    .limit(1);
  if (row?.scope !== 'organization') return null;
  const ownerName = await lookupActorName(database, target.orgId, row.ownerActorId);

  return {
    kind: 'view',
    orgId: target.orgId,
    recordId: row.id,
    typeLabel: vocabularyLabel(skin, 'view'),
    identifier: recordIdentifier('view', row.id),
    title: row.name,
    badge: `${row.target} view`,
    ownerName,
    targetDate: null,
    parentContext: null,
  };
}

const CARD_RESOLVERS: Readonly<
  Record<
    DocketUnfurlKind,
    (
      target: ParsedDocketUrl,
      skin: VocabularySkin,
      database: Database,
    ) => Promise<ResolvedPublicCard | null>
  >
> = {
  task: resolveTaskCard,
  project: resolveProjectCard,
  cycle: resolveCycleCard,
  initiative: resolveInitiativeCard,
  program: resolveProgramCard,
  milestone: resolveMilestoneCard,
  deliverable: resolveDeliverableCard,
  view: resolveViewCard,
};

/**
 * Resolve one parsed Docket URL to public unfurl metadata, or `null` when restricted,
 * personal-workspace, missing, or cross-workspace.
 */
export async function resolvePublicCard(
  target: ParsedDocketUrl,
  ctx: UnfurlLookupContext,
): Promise<ResolvedPublicCard | null> {
  if (!ctx.linkedOrgIds.has(target.orgId)) return null;
  if (ctx.bindingOrgId && ctx.bindingOrgId !== target.orgId) return null;

  const [org] = await ctx.database
    .select({ isPersonal: organization.isPersonal, vocabulary: organization.vocabulary })
    .from(organization)
    .where(and(eq(organization.id, target.orgId), isNull(organization.archivedAt)))
    .limit(1);
  if (!org || org.isPersonal) return null;
  return CARD_RESOLVERS[target.kind](target, org.vocabulary, ctx.database);
}
