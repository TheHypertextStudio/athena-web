/**
 * `@docket/api` — shared types and context contracts for work-graph reconciliation.
 *
 * @remarks
 * Leaf module in the `integration-reconcile-graph` DAG. Holds row aliases, public tally/context
 * types, and named parameter interfaces so every function in sibling modules avoids inline object
 * parameter types.
 */
import { type cycle, type label, type project, type task } from '@docket/db';
import type { WorkGraphConnector, WorkGraphSnapshot } from '@docket/integrations';

import { type ResolvedStatus } from '../../lib/work-status';

import { type IntegrationRow } from '../integration-provider';

/** Selected label row shape read during work-graph reconciliation. */
export type LabelRow = typeof label.$inferSelect;

/** Selected project row shape read during work-graph reconciliation. */
export type ProjectRow = typeof project.$inferSelect;

/** Selected cycle row shape read during work-graph reconciliation. */
export type CycleRow = typeof cycle.$inferSelect;

/** Selected task row shape read during work-graph reconciliation. */
export type TaskRow = typeof task.$inferSelect;

/** Per-entity-kind outcome tally for one reconcile pass. */
export interface KindTally {
  /** Rows newly inserted from the provider. */
  created: number;
  /** Rows whose fields were updated from a newer/changed provider entity. */
  updated: number;
  /** Rows skipped this pass (no-op: not newer, not dirty, or nothing changed). */
  skipped: number;
  /** Rows removed via an explicit tombstone (task archived; project canceled). */
  removed: number;
  /** Dirty rows whose local edits were pushed to the provider (tasks only). */
  pushed: number;
}

/** The per-entity-kind tallies for a whole {@link reconcileWorkGraph} pass. */
export interface WorkGraphReconcileResult {
  readonly labels: KindTally;
  readonly projects: KindTally;
  readonly cycles: KindTally;
  readonly tasks: KindTally;
}

/** Create a zeroed {@link KindTally} for one entity kind. */
export function emptyTally(): KindTally {
  return { created: 0, updated: 0, skipped: 0, removed: 0, pushed: 0 };
}

/**
 * The shared context every single-entity applier reads and mutates.
 *
 * @remarks
 * The `existing*` maps are authoritative for existence: a miss means "insert", never "go
 * query" — the orchestrator preloads the integration's existing rows once (batched). The
 * `*IdByExternal` result maps are populated as rows are upserted so later phases resolve
 * cross-references (a task's project/cycle/labels/parent) without further reads.
 */
export interface GraphApplyContext {
  readonly orgId: string;
  readonly actorId: string;
  readonly integrationId: string;
  /** The source provider workspace's zero-based fiscal start month for broad Project dates. */
  readonly sourceFiscalYearStartMonth: number;
  /** Whether local→provider pushes are enabled for this integration. */
  readonly writeBack: boolean;
  /** The reconcile clock (cycle-status derivation, tombstone stamps). */
  readonly now: Date;
  /** `externalUserId → actorId | null` for this snapshot's users. */
  readonly identityMap: ReadonlyMap<string, string | null>;
  /** Resolve an external team id to its mapped Docket team id, or `undefined` when unmapped. */
  readonly resolveTeam: (externalTeamId: string) => string | undefined;
  /** Each mapped Docket team's Task statuses, keyed by Docket team id (for state resolution). */
  readonly statesByTeam: ReadonlyMap<string, readonly ResolvedStatus[]>;
  /** The workspace's Project statuses, in board order (Projects follow the workspace set). */
  readonly projectStatuses: readonly ResolvedStatus[];
  readonly existingLabelsByExternal: ReadonlyMap<string, LabelRow>;
  readonly existingLabelsByScopeName: ReadonlyMap<string, LabelRow>;
  readonly existingProjectsByExternal: ReadonlyMap<string, ProjectRow>;
  readonly existingCyclesByExternal: ReadonlyMap<string, CycleRow>;
  readonly existingTasksByExternal: ReadonlyMap<string, TaskRow>;
  readonly labelIdByExternal: Map<string, string>;
  readonly projectIdByExternal: Map<string, string>;
  readonly cycleIdByExternal: Map<string, string>;
  readonly taskIdByExternal: Map<string, string>;
  /**
   * The accumulating per-entity-kind tallies this apply writes into.
   *
   * @remarks
   * {@link reconcileWorkGraph} owns one and threads it through every phase; a standalone caller
   * (the Slice-3b webhook applier) passes its own to observe the single-entity outcome.
   */
  readonly result: WorkGraphReconcileResult;
}

/** The direction a snapshot work item flows in the pull pass. */
export type WorkItemPullAction =
  /** New external item → create a linked task. */
  | 'insert'
  /** Provider is the newer side → apply its fields onto the local task. */
  | 'pull'
  /** Explicit tombstone → archive the local task. */
  | 'archive'
  /** Nothing to do in the pull pass (unchanged, or local-dirty-wins → the push phase handles it). */
  | 'noop';

/** Local linked task timestamps compared against the remote anchor during reconciliation. */
export interface LocalWorkItemTimestamps {
  readonly updatedAt: Date;
  readonly externalUpdatedAt: Date | null;
}

/** Options controlling whether dirty local edits win over remote updates. */
export interface PlanWorkItemReconcileOptions {
  readonly writeBack: boolean;
}

/** Input payload for orchestrating a full {@link reconcileWorkGraph} pass. */
export interface ReconcileWorkGraphInput {
  orgId: string;
  actorId: string;
  row: IntegrationRow;
  snapshot: WorkGraphSnapshot;
  connector: WorkGraphConnector;
  now: Date;
}
