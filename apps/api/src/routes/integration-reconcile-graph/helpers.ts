/**
 * `@docket/api` — pure status, scope, and timestamp helpers for work-graph reconciliation.
 */
import { type WorkStatusCategory } from '@docket/work/work-status-contract';
import type { ExternalStateType } from '@docket/integrations';

import { ConflictError } from '../../error';
import { loadStatusSets, type ResolvedStatus } from '../../lib/work-status';

import type { GraphApplyContext } from './types';

/** Whether a mirrored row has local edits not yet reflected at the provider (the dirty rule). */
export function isDirty(updatedAt: Date, externalUpdatedAt: Date | null): boolean {
  return externalUpdatedAt !== null && updatedAt.getTime() > externalUpdatedAt.getTime();
}

/** The Docket category an external state type maps onto (triage folds into backlog). */
export function toStatusCategory(stateType: ExternalStateType): WorkStatusCategory {
  return stateType === 'triage' ? 'backlog' : stateType;
}

/**
 * The status in a set that behaves as a category, else the set's first.
 *
 * @remarks
 * A workspace defines its own statuses and may name none of a given category, so a connector
 * mapping work in settles on the set's first status — the earliest point on the board — which is
 * a status the set genuinely contains. An empty set has no answer at all, and the callers turn
 * that `undefined` into a descriptive mapping error.
 */
export function pickStatus(
  statuses: readonly ResolvedStatus[],
  category: WorkStatusCategory,
): ResolvedStatus | undefined {
  return statuses.find((status) => status.category === category) ?? statuses[0];
}

/**
 * Resolve the Docket status an external state type maps onto, within one team's Task set.
 *
 * @throws {ConflictError} When the team defines no statuses to map onto.
 */
export function resolveStatus(
  statuses: readonly ResolvedStatus[],
  stateType: ExternalStateType,
): ResolvedStatus {
  const status = pickStatus(statuses, toStatusCategory(stateType));
  if (status === undefined) {
    throw new ConflictError(
      'Team has no statuses to map an external work item onto',
      'no_statuses',
    );
  }
  return status;
}

/** The category of a Docket status key (defaults to backlog for a key the set no longer has). */
export function categoryOfKey(
  statuses: readonly ResolvedStatus[],
  key: string,
): WorkStatusCategory {
  return statuses.find((status) => status.key === key)?.category ?? 'backlog';
}

/** The scope key a label dedupes on: its Docket team (or the org, when workspace-level) + name. */
export function labelScopeKey(teamId: string | null, name: string): string {
  return `${teamId ?? '@org'}::${name}`;
}

/** The mapped Docket team of the first external team id that resolves, or `undefined`. */
export function firstMappedTeam(
  ctx: GraphApplyContext,
  externalTeamIds: readonly string[],
): string | undefined {
  for (const extId of externalTeamIds) {
    const teamId = ctx.resolveTeam(extId);
    if (teamId !== undefined) return teamId;
  }
  return undefined;
}

/** Index mirror rows by their (non-null) external id. */
export function indexByExternal<T extends { externalId: string | null }>(
  rows: readonly T[],
): Map<string, T> {
  const map = new Map<string, T>();
  for (const row of rows) {
    if (row.externalId) map.set(row.externalId, row);
  }
  return map;
}

/** Load a single team's Task statuses (fallback when it isn't in the preloaded map). */
export async function teamStatuses(
  orgId: string,
  teamId: string,
): Promise<readonly ResolvedStatus[]> {
  const sets = await loadStatusSets(orgId, { entityTypes: ['task'], teamIds: [teamId] });
  const statuses = sets.for('task', teamId);
  if (statuses.length === 0)
    throw new ConflictError('Team has no statuses to reconcile against', 'no_statuses');
  return statuses;
}
