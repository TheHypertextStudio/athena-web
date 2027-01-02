/**
 * `@docket/api` — single-entity appliers for external labels, projects, and cycles.
 *
 * @remarks
 * These appliers trust the preloaded maps on {@link GraphApplyContext} as authoritative for
 * existence so both the batch reconciler and standalone webhook callers avoid per-entity reads.
 */
import { eq } from 'drizzle-orm';
import { cycle, db, label, project } from '@docket/db';
import type { ExternalCycle, ExternalLabel, ExternalProject } from '@docket/integrations';

import { ConflictError } from '../../error';
import { assertPlanningDateRange, planningDatePatch } from '../../lib/planning-timeframe';
import { recordCreatedRow } from '../../lib/provenance/record-created';

import { deriveCycleStatus, mapProjectCategory } from '../integration-work-item-values';

import { firstMappedTeam, isDirty, labelScopeKey, pickStatus } from './helpers';
import type { GraphApplyContext, LabelRow, ProjectRow } from './types';

interface ProjectFieldPatch {
  name: string;
  description: string | null;
  leadId: string | null;
  teamId: string;
  status: string;
  statusId: string;
  startDate: Date | null;
  startDateResolution: ProjectRow['startDateResolution'];
  startDateFiscalYearStartMonth: number | null;
  targetDate: Date | null;
  targetDateResolution: ProjectRow['targetDateResolution'];
  targetDateFiscalYearStartMonth: number | null;
  externalUrl: string;
  externalUpdatedAt: Date;
  updatedAt: Date;
}

interface CycleFieldPatch {
  teamId: string;
  number: number;
  name: string | null;
  startsAt: Date;
  endsAt: Date;
  status: ReturnType<typeof deriveCycleStatus>;
  externalUrl: null;
  externalUpdatedAt: Date;
  updatedAt: Date;
  archivedAt?: Date;
}

async function updateLinkedLabel(
  ctx: GraphApplyContext,
  linked: LabelRow,
  ext: ExternalLabel,
): Promise<void> {
  ctx.labelIdByExternal.set(ext.externalId, linked.id);
  if (linked.name !== ext.name || linked.color !== ext.color) {
    await db.update(label).set({ name: ext.name, color: ext.color }).where(eq(label.id, linked.id));
    ctx.result.labels.updated += 1;
    return;
  }
  ctx.result.labels.skipped += 1;
}

async function adoptOrSkipNativeLabel(
  ctx: GraphApplyContext,
  native: LabelRow,
  ext: ExternalLabel,
): Promise<void> {
  if (native.externalId === null) {
    // Adopt the native row: stamp provenance (and refresh color) instead of duplicating.
    await db
      .update(label)
      .set({
        sourceIntegrationId: ctx.integrationId,
        externalId: ext.externalId,
        color: ext.color,
      })
      .where(eq(label.id, native.id));
    ctx.labelIdByExternal.set(ext.externalId, native.id);
    ctx.result.labels.updated += 1;
    return;
  }
  // A same-name label already belongs to another integration — can't adopt or duplicate.
  ctx.result.labels.skipped += 1;
}

/**
 * Upsert one external label into its Docket scope, adopting a name-colliding native label.
 *
 * @remarks
 * A workspace-level label (`externalTeamId` absent) lands org-level (`teamId = null`); a
 * team-scoped label lands in the mapped Docket team, and is skipped when that team is unmapped.
 * Provenance `(sourceIntegrationId, externalId)` is the identity: an existing linked row is
 * updated in place (rename/recolor propagation). When no linked row exists but a NATIVE label of
 * the same name occupies the scope, that row is ADOPTED (stamped with provenance) rather than
 * duplicated — the scope's name uniqueness makes a second insert impossible anyway. Records into
 * {@link GraphApplyContext.labelIdByExternal} for the task-label join phase.
 */
export async function applyLabel(ctx: GraphApplyContext, ext: ExternalLabel): Promise<void> {
  const scopeTeamId = ext.externalTeamId ? ctx.resolveTeam(ext.externalTeamId) : null;
  // A team-scoped label whose team isn't mapped is not synced (explicit, no fallback).
  if (ext.externalTeamId && scopeTeamId === undefined) return;
  /* v8 ignore next -- @preserve defensive: `resolveTeam` never returns `null` (only `string |
   * undefined`), and the guard above already excludes `undefined` when `externalTeamId` is set,
   * so `scopeTeamId` is always a string here — the `?? null` only guards the type, not a real
   * runtime path. */
  const teamId = ext.externalTeamId ? (scopeTeamId ?? null) : null;

  const linked = ctx.existingLabelsByExternal.get(ext.externalId);
  if (linked) {
    await updateLinkedLabel(ctx, linked, ext);
    return;
  }

  const native = ctx.existingLabelsByScopeName.get(labelScopeKey(teamId, ext.name));
  if (native) {
    await adoptOrSkipNativeLabel(ctx, native, ext);
    return;
  }

  const inserted = await db
    .insert(label)
    .values({
      organizationId: ctx.orgId,
      name: ext.name,
      color: ext.color,
      ...(teamId !== null ? { teamId } : {}),
      sourceIntegrationId: ctx.integrationId,
      externalId: ext.externalId,
    })
    .returning({ id: label.id });
  const row = inserted[0];
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('label insert returned no row');
  ctx.labelIdByExternal.set(ext.externalId, row.id);
  ctx.result.labels.created += 1;
}

function buildProjectFields(
  ctx: GraphApplyContext,
  ext: ExternalProject,
  teamId: string,
  anchor: Date,
): ProjectFieldPatch {
  const leadId = ext.leadExternalId ? (ctx.identityMap.get(ext.leadExternalId) ?? null) : null;
  const status = pickStatus(
    ctx.projectStatuses,
    ext.removed ? 'canceled' : mapProjectCategory(ext.state),
  );
  if (status === undefined) {
    throw new ConflictError(
      'This workspace has no statuses to map an external project onto',
      'no_statuses',
    );
  }
  const start = planningDatePatch(
    { date: ext.startDate ?? null, resolution: ext.startDateResolution ?? null },
    ctx.sourceFiscalYearStartMonth,
    'start',
    'startDate',
    'startDateResolution',
  );
  const target = planningDatePatch(
    { date: ext.targetDate ?? null, resolution: ext.targetDateResolution ?? null },
    ctx.sourceFiscalYearStartMonth,
    'target',
    'targetDate',
    'targetDateResolution',
  );
  /* v8 ignore next -- @preserve both calls supply an explicit date or null */
  if (start === undefined || target === undefined) throw new Error('external timeframe missing');
  assertPlanningDateRange(start.date, target.date);
  return {
    name: ext.name,
    description: ext.description ?? null,
    leadId,
    teamId,
    status: status.key,
    statusId: status.id,
    startDate: start.date,
    startDateResolution: start.resolution,
    startDateFiscalYearStartMonth: start.fiscalYearStartMonth,
    targetDate: target.date,
    targetDateResolution: target.resolution,
    targetDateFiscalYearStartMonth: target.fiscalYearStartMonth,
    externalUrl: ext.url,
    externalUpdatedAt: anchor,
    updatedAt: anchor,
  };
}

/**
 * Upsert one external project into its mapped Docket team with LWW conflict handling.
 *
 * @remarks
 * Projects are pull-only (no push phase), so a locally-edited mirrored project is preserved only
 * while the provider hasn't changed; once the provider is newer it overwrites the stale local
 * edit (documented, not silent). The Docket team is the mapped team of the FIRST of the project's
 * shared external teams that resolves (m2m flattening); a project shared only with unmapped teams
 * is skipped. `removed: true` lands the project in the workspace's canceled-category Project
 * status (never a delete). Lead resolves via the identity map (unmatched ⇒ null lead, never a
 * fallback).
 *
 * @throws {ConflictError} When the workspace defines no Project statuses to map onto.
 */
export async function applyProject(ctx: GraphApplyContext, ext: ExternalProject): Promise<void> {
  const teamId = firstMappedTeam(ctx, ext.externalTeamIds);
  if (teamId === undefined) {
    ctx.result.projects.skipped += 1;
    return;
  }
  const anchor = new Date(ext.updatedAt);
  const fields = buildProjectFields(ctx, ext, teamId, anchor);

  const existing = ctx.existingProjectsByExternal.get(ext.externalId);
  if (!existing) {
    // A tombstone for a project we never mirrored is a no-op — materializing an already-archived
    // Linear project as a `canceled` row from nothing is noise.
    if (ext.removed) {
      ctx.result.projects.skipped += 1;
      return;
    }
    const [row] = await db
      .insert(project)
      .values({
        organizationId: ctx.orgId,
        source: 'linked',
        sourceIntegrationId: ctx.integrationId,
        externalId: ext.externalId,
        createdBy: ctx.actorId,
        ...fields,
      })
      .returning();
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!row) throw new Error('project insert returned no row');
    await recordCreatedRow('project', row, 'sync_create');
    ctx.projectIdByExternal.set(ext.externalId, row.id);
    ctx.result.projects.created += 1;
    return;
  }

  ctx.projectIdByExternal.set(ext.externalId, existing.id);
  const remoteNewer = existing.externalUpdatedAt === null || anchor > existing.externalUpdatedAt;
  const localDirty = isDirty(existing.updatedAt, existing.externalUpdatedAt);
  if ((localDirty && !remoteNewer) || !remoteNewer) {
    ctx.result.projects.skipped += 1;
    return;
  }
  await db.update(project).set(fields).where(eq(project.id, existing.id));
  if (ext.removed) ctx.result.projects.removed += 1;
  else ctx.result.projects.updated += 1;
}

function buildCycleFields(
  ctx: GraphApplyContext,
  ext: ExternalCycle,
  teamId: string,
  anchor: Date,
): CycleFieldPatch {
  return {
    teamId,
    number: ext.number,
    name: ext.name ?? null,
    startsAt: new Date(ext.startsAt),
    endsAt: new Date(ext.endsAt),
    status: deriveCycleStatus(ext, ctx.now),
    externalUrl: null,
    externalUpdatedAt: anchor,
    updatedAt: anchor,
    ...(ext.removed ? { archivedAt: ctx.now } : {}),
  };
}

/**
 * Upsert one external cycle into its mapped Docket team with LWW conflict handling.
 *
 * @remarks
 * Cycles are pull-only like projects. Status is derived from the cycle's dates (see
 * {@link deriveCycleStatus}) since there is no external status to mirror. A cycle on an unmapped
 * team is skipped; a `removed: true` tombstone soft-archives the row (`archivedAt`) rather than
 * deleting it, since the `cycleStatus` enum has no canceled member.
 */
export async function applyCycle(ctx: GraphApplyContext, ext: ExternalCycle): Promise<void> {
  const teamId = ctx.resolveTeam(ext.externalTeamId);
  if (teamId === undefined) {
    ctx.result.cycles.skipped += 1;
    return;
  }
  const anchor = new Date(ext.updatedAt);
  const fields = buildCycleFields(ctx, ext, teamId, anchor);

  const existing = ctx.existingCyclesByExternal.get(ext.externalId);
  if (!existing) {
    // A tombstone for a cycle we never mirrored is a no-op — don't materialize an already-archived
    // Linear cycle from nothing.
    if (ext.removed) {
      ctx.result.cycles.skipped += 1;
      return;
    }
    const inserted = await db
      .insert(cycle)
      .values({
        organizationId: ctx.orgId,
        source: 'linked',
        sourceIntegrationId: ctx.integrationId,
        externalId: ext.externalId,
        createdBy: ctx.actorId,
        ...fields,
      })
      .returning({ id: cycle.id });
    const row = inserted[0];
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!row) throw new Error('cycle insert returned no row');
    ctx.cycleIdByExternal.set(ext.externalId, row.id);
    ctx.result.cycles.created += 1;
    return;
  }

  ctx.cycleIdByExternal.set(ext.externalId, existing.id);
  const remoteNewer = existing.externalUpdatedAt === null || anchor > existing.externalUpdatedAt;
  const localDirty = isDirty(existing.updatedAt, existing.externalUpdatedAt);
  if ((localDirty && !remoteNewer) || !remoteNewer) {
    ctx.result.cycles.skipped += 1;
    return;
  }
  await db.update(cycle).set(fields).where(eq(cycle.id, existing.id));
  if (ext.removed) ctx.result.cycles.removed += 1;
  else ctx.result.cycles.updated += 1;
}
