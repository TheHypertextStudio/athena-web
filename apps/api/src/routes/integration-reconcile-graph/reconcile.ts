/**
 * `@docket/api` — phased work-graph reconciliation orchestrator.
 *
 * @remarks
 * Coordinates the full two-way mirror pass: users → labels → projects → cycles → legacy re-key
 * healing → work items → parent/blocking/label linkage → native & dirty write-back.
 */
import { and, eq } from 'drizzle-orm';
import { cycle, db, label, organization, project, task } from '@docket/db';
import { ConnectorConfig } from '@docket/connections/integration-contract';
import type { WorkGraphSnapshot } from '@docket/integrations';

import { ConflictError } from '../../error';
import { loadStatusSets, type ResolvedStatus } from '../../lib/work-status';

import { syncExternalActors } from '../integration-identity';
import { resolveImportTeam } from '../integration-import';
import { type IntegrationRow } from '../integration-provider';

import { applyWorkItem } from './apply-work-item';
import { applyCycle, applyLabel, applyProject } from './entity-appliers';
import {
  diffTaskLabels,
  healLegacyReKeys,
  linkBlockingRelationships,
  linkParents,
} from './graph-links';
import { indexByExternal, labelScopeKey } from './helpers';
import { pushDirtyTasks, pushNewNativeTasks } from './push-writeback';
import {
  emptyTally,
  type GraphApplyContext,
  type LabelRow,
  type ReconcileWorkGraphInput,
  type TaskRow,
  type WorkGraphReconcileResult,
} from './types';

interface LoadedStatuses {
  statesByTeam: Map<string, readonly ResolvedStatus[]>;
  projectStatuses: readonly ResolvedStatus[];
}

interface PreloadedContextResult {
  ctx: GraphApplyContext;
  existingTasksByExternal: Map<string, TaskRow>;
}

/**
 * Build the external-team → Docket-team resolver from config.
 *
 * @remarks
 * `teamMappings` (when non-empty) is authoritative: only its external teams resolve. Otherwise
 * the legacy interpretation — `listIds` selects which external teams sync (absent ⇒ all) and
 * `resolveImportTeam` (honoring `config.teamId`) is the single landing team for all of them.
 */
async function buildTeamResolver(
  orgId: string,
  row: IntegrationRow,
): Promise<(externalTeamId: string) => string | undefined> {
  const config = ConnectorConfig.safeParse(row.config).data ?? {};
  const mappings = config.teamMappings;
  if (mappings && mappings.length > 0) {
    const byExternal = new Map(mappings.map((m) => [m.externalTeamId, m.teamId] as const));
    return (externalTeamId) => byExternal.get(externalTeamId);
  }
  const singleTeam = await resolveImportTeam(orgId, row);
  const allowed = config.listIds && config.listIds.length > 0 ? new Set(config.listIds) : null;
  return (externalTeamId) =>
    allowed === null || allowed.has(externalTeamId) ? singleTeam : undefined;
}

/**
 * Load every status a snapshot entity could land in, in one query.
 *
 * @remarks
 * A snapshot whose teams all resolve to nothing has no entity to land, so it skips the query.
 */
async function loadSnapshotStatuses(
  orgId: string,
  snapshot: WorkGraphSnapshot,
  resolveTeam: (externalTeamId: string) => string | undefined,
): Promise<LoadedStatuses> {
  const teamIds = new Set<string>();
  const add = (extTeamId: string) => {
    const teamId = resolveTeam(extTeamId);
    if (teamId !== undefined) teamIds.add(teamId);
  };
  for (const item of snapshot.items) add(item.externalTeamId);
  for (const c of snapshot.cycles) add(c.externalTeamId);
  for (const p of snapshot.projects) for (const t of p.externalTeamIds) add(t);
  const statesByTeam = new Map<string, readonly ResolvedStatus[]>();
  if (teamIds.size === 0) return { statesByTeam, projectStatuses: [] };

  const sets = await loadStatusSets(orgId, {
    entityTypes: ['task', 'project'],
    teamIds: [...teamIds],
  });
  for (const teamId of teamIds) statesByTeam.set(teamId, sets.for('task', teamId));
  return { statesByTeam, projectStatuses: sets.for('project') };
}

async function resolveFiscalYearStartMonth(
  orgId: string,
  row: IntegrationRow,
  snapshot: WorkGraphSnapshot,
): Promise<number> {
  const [workspaceSettings] = await db
    .select({ fiscalYearStartMonth: organization.fiscalYearStartMonth })
    .from(organization)
    .where(eq(organization.id, orgId))
    .limit(1);
  if (!workspaceSettings) throw new ConflictError('Workspace settings are unavailable');
  if (row.provider === 'linear' && snapshot.fiscalYearStartMonth === undefined) {
    throw new ConflictError('Linear work graph is missing its fiscal year start month');
  }
  return snapshot.fiscalYearStartMonth ?? workspaceSettings.fiscalYearStartMonth;
}

async function preloadGraphContext(
  input: ReconcileWorkGraphInput,
  result: WorkGraphReconcileResult,
): Promise<PreloadedContextResult> {
  const { orgId, actorId, row, snapshot, now } = input;
  const identityMap = await syncExternalActors(orgId, row.id, snapshot.users);
  const resolveTeam = await buildTeamResolver(orgId, row);
  const { statesByTeam, projectStatuses } = await loadSnapshotStatuses(
    orgId,
    snapshot,
    resolveTeam,
  );
  const sourceFiscalYearStartMonth = await resolveFiscalYearStartMonth(orgId, row, snapshot);

  // Preload the integration's existing mirrored rows (authoritative existence — no per-item reads).
  const [existingLabels, existingProjects, existingCycles, existingTasks] = await Promise.all([
    db.select().from(label).where(eq(label.organizationId, orgId)),
    db
      .select()
      .from(project)
      .where(and(eq(project.sourceIntegrationId, row.id), eq(project.source, 'linked'))),
    db
      .select()
      .from(cycle)
      .where(and(eq(cycle.sourceIntegrationId, row.id), eq(cycle.source, 'linked'))),
    db
      .select()
      .from(task)
      .where(and(eq(task.sourceIntegrationId, row.id), eq(task.source, 'linked'))),
  ]);

  const existingLabelsByExternal = new Map<string, LabelRow>();
  const existingLabelsByScopeName = new Map<string, LabelRow>();
  for (const l of existingLabels) {
    existingLabelsByScopeName.set(labelScopeKey(l.teamId, l.name), l);
    if (l.sourceIntegrationId === row.id && l.externalId) {
      existingLabelsByExternal.set(l.externalId, l);
    }
  }
  const existingTasksByExternal = indexByExternal(existingTasks);

  return {
    existingTasksByExternal,
    ctx: {
      orgId,
      actorId,
      integrationId: row.id,
      sourceFiscalYearStartMonth,
      writeBack: row.writeBack,
      now,
      identityMap,
      resolveTeam,
      statesByTeam,
      projectStatuses,
      existingLabelsByExternal,
      existingLabelsByScopeName,
      existingProjectsByExternal: indexByExternal(existingProjects),
      existingCyclesByExternal: indexByExternal(existingCycles),
      existingTasksByExternal,
      labelIdByExternal: new Map(),
      projectIdByExternal: new Map(),
      cycleIdByExternal: new Map(),
      taskIdByExternal: new Map(),
      result,
    },
  };
}

/**
 * Reconcile one integration's work graph against a pulled snapshot — the two-way mirror.
 *
 * @remarks
 * Runs the ordered phases (users → labels → projects → cycles → work items → parent/label
 * linkage → push), each applying the same LWW + echo-guard discipline. Team routing comes from
 * `config.teamMappings` when present (an unmapped external team is not synced); otherwise the
 * legacy `listIds` + single-`teamId`/`resolveImportTeam` interpretation applies. Absence from the
 * snapshot never deletes; only explicit tombstones archive/cancel.
 *
 * @param input.orgId - The active organization.
 * @param input.actorId - The sync-runner actor (recorded as `createdBy` on inserts).
 * @param input.row - The integration being synced (`id`/`config`/`writeBack`/`provider`).
 * @param input.snapshot - The pulled work graph.
 * @param input.connector - The work-graph connector (push + `listTeamStates`).
 * @param input.now - The reconcile clock.
 * @returns the per-entity-kind tallies for the pass.
 * @throws {ConflictError} When the compat path can't resolve a single landing team.
 */
export async function reconcileWorkGraph(
  input: ReconcileWorkGraphInput,
): Promise<WorkGraphReconcileResult> {
  const { row, snapshot, connector } = input;
  const result: WorkGraphReconcileResult = {
    labels: emptyTally(),
    projects: emptyTally(),
    cycles: emptyTally(),
    tasks: emptyTally(),
  };

  const { ctx, existingTasksByExternal } = await preloadGraphContext(input, result);

  // Phase 2–4 — labels, then projects, then cycles (tasks depend on the latter two's maps).
  for (const l of snapshot.labels) await applyLabel(ctx, l);
  for (const p of snapshot.projects) await applyProject(ctx, p);
  for (const c of snapshot.cycles) await applyCycle(ctx, c);

  // Phase 5 — work items, pass A: legacy re-key healing, then per-item LWW.
  await healLegacyReKeys(ctx, snapshot.items, existingTasksByExternal);
  for (const item of snapshot.items) await applyWorkItem(ctx, item);

  // Phase 6 — pass B: parent linkage, blocking relationships, and task-label join diff.
  await linkParents(ctx, snapshot.items);
  await linkBlockingRelationships(ctx, snapshot.items);
  await diffTaskLabels(ctx, snapshot.items);

  // Phase 7 — push dirty local edits (and opted-in native tasks) back to the provider.
  if (row.writeBack) {
    await pushNewNativeTasks(ctx, connector, row);
    await pushDirtyTasks(ctx, connector);
  }

  return result;
}
