/**
 * `@docket/api` — work-graph reconciliation (the two-way mirror for Linear).
 *
 * @remarks
 * Thin barrel over `./integration-reconcile-graph/*`. Consumes a {@link WorkGraphSnapshot} pulled
 * from a work-graph connector and reconciles its users, labels, projects, cycles, and work items
 * into first-party rows using last-write-wins (LWW) + echo-guard `externalUpdatedAt` anchors.
 *
 * - {@link planWorkItemReconcile} decides the per-item pull direction purely.
 * - {@link applyLabel}, {@link applyProject}, {@link applyCycle}, and {@link applyWorkItem}
 *   apply single entities against a preloaded {@link GraphApplyContext}.
 * - {@link reconcileWorkGraph} orchestrates all phased reads, applies, cross-links, and pushes.
 */
export type {
  GraphApplyContext,
  KindTally,
  WorkGraphReconcileResult,
  WorkItemPullAction,
} from './integration-reconcile-graph/types';
export {
  applyWorkItem,
  planWorkItemReconcile,
} from './integration-reconcile-graph/apply-work-item';
export {
  applyCycle,
  applyLabel,
  applyProject,
} from './integration-reconcile-graph/entity-appliers';
export { reconcileWorkGraph } from './integration-reconcile-graph/reconcile';
