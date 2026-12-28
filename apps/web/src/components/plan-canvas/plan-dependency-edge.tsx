'use client';

/**
 * `components/plan-canvas/plan-dependency-edge` — a dependency between two items on the plan.
 *
 * @remarks
 * Rows in one container sit {@link PLAN_TASK_GAP} units apart and cover whatever runs behind them,
 * so a line between their top and bottom handles shows only as specks in the gaps. Between two
 * such rows this edge leaves the first row's left side, runs down the container's inset and points
 * into the second row's left side. Every other pair keeps the shared curve.
 */
import { type EdgeProps, type InternalNode, useInternalNode } from '@xyflow/react';
import { memo, type JSX } from 'react';

import DependencyEdge, { type DependencyRoute } from '@/components/canvas/dependency-edge';

/** How far left of the outermost row the line runs. It has to stay inside the container's inset. */
const RUN_OFFSET = 6;
/** How far left of vertically stacked initiative cards a `nested_under` edge runs. */
const NESTED_RUN_OFFSET = 18;
/** The radius of the two corners, capped by half the distance between the rows. */
const CORNER_RADIUS = 4;

/** The middle of a row's left side, in canvas units. */
interface RowSide {
  readonly x: number;
  readonly y: number;
}

/**
 * The route between two rows of one container, down their left side.
 *
 * @param from - The left side of the row the dependency starts at.
 * @param to - The left side of the row it points into.
 * @param offset - Horizontal clearance left of the outer card or row edge.
 * @returns the path and where its remove control sits.
 */
export function rowSideRoute(from: RowSide, to: RowSide, offset = RUN_OFFSET): DependencyRoute {
  const run = Math.min(from.x, to.x) - offset;
  const radius = Math.min(CORNER_RADIUS, Math.abs(to.y - from.y) / 2);
  const turn = to.y > from.y ? radius : -radius;
  return {
    path: [
      `M ${String(from.x)},${String(from.y)}`,
      `L ${String(run + radius)},${String(from.y)}`,
      `Q ${String(run)},${String(from.y)} ${String(run)},${String(from.y + turn)}`,
      `L ${String(run)},${String(to.y - turn)}`,
      `Q ${String(run)},${String(to.y)} ${String(run + radius)},${String(to.y)}`,
      `L ${String(to.x)},${String(to.y)}`,
    ].join(' '),
    labelX: run,
    labelY: (from.y + to.y) / 2,
  };
}

/** The middle of a node's left side, or `null` before React Flow has measured it. */
function leftSide(node: InternalNode): RowSide | null {
  const height = node.measured.height;
  if (height === undefined) return null;
  const { x, y } = node.internals.positionAbsolute;
  return { x, y: y + height / 2 };
}

/** The side route for rows of one container or stacked `nested_under` initiatives. */
function routeBetween(
  source: InternalNode | undefined,
  target: InternalNode | undefined,
  edgeKind: unknown,
): DependencyRoute | undefined {
  if (edgeKind === 'nested_under' && source !== undefined && target !== undefined) {
    const from = leftSide(source);
    const to = leftSide(target);
    return from === null || to === null ? undefined : rowSideRoute(from, to, NESTED_RUN_OFFSET);
  }
  if (source?.parentId === undefined || source.parentId !== target?.parentId) return undefined;
  const from = leftSide(source);
  const to = leftSide(target);
  return from === null || to === null ? undefined : rowSideRoute(from, to);
}

function PlanDependencyEdgeComponent(props: EdgeProps): JSX.Element {
  const source = useInternalNode(props.source);
  const target = useInternalNode(props.target);
  const edgeKind = (props.data as { kind?: unknown } | undefined)?.kind;
  return <DependencyEdge {...props} route={routeBetween(source, target, edgeKind)} />;
}

/** Memoised so an edit elsewhere on the board does not redraw every edge. */
const PlanDependencyEdge = memo(PlanDependencyEdgeComponent);
export default PlanDependencyEdge;
