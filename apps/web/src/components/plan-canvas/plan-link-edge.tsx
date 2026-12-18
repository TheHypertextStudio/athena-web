'use client';

/**
 * `components/plan-canvas/plan-link-edge` — an initiative-to-project membership link.
 *
 * @remarks
 * A solid, low-contrast stroke (`on-surface-variant` at 35%), because it states a relationship
 * rather than an order: a project belongs to an initiative. It carries no arrowhead and sits
 * lighter than the dependency edge, so a dependency still reads heavier. It is
 * never selectable and never removable from the canvas — membership changes in the inspector — so
 * it carries no hit area and no control.
 *
 * In a portrait board the link leaves the initiative's bottom edge and enters a container from
 * its left, so it is drawn as a spine segment with one rounded elbow rather than a curve: links to
 * every container share the same vertical run, and the board reads as a tree.
 */
import { BaseEdge, type EdgeProps, getBezierPath, Position } from '@xyflow/react';
import { memo, type JSX } from 'react';

/** The elbow's corner radius, in canvas units, capped by the room the elbow has. */
const ELBOW_RADIUS = 10;

/**
 * A path straight down from the source, turning right into the target.
 *
 * @param sx - Source x, on the spine.
 * @param sy - Source y, the initiative's bottom edge.
 * @param tx - Target x, the container's left edge.
 * @param ty - Target y, the container header's middle.
 * @returns an SVG path.
 */
export function spineElbowPath(sx: number, sy: number, tx: number, ty: number): string {
  const radius = Math.max(0, Math.min(ELBOW_RADIUS, tx - sx, ty - sy));
  return `M ${sx},${sy} L ${sx},${ty - radius} Q ${sx},${ty} ${sx + radius},${ty} L ${tx},${ty}`;
}

function PlanLinkEdgeComponent({
  id,
  sourceX,
  sourceY,
  targetX,
  targetY,
  sourcePosition,
  targetPosition,
}: EdgeProps): JSX.Element {
  const path =
    sourcePosition === Position.Bottom && targetPosition === Position.Left
      ? spineElbowPath(sourceX, sourceY, targetX, targetY)
      : getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })[0];
  return (
    <BaseEdge
      id={id}
      path={path}
      interactionWidth={0}
      style={{
        stroke: 'var(--color-on-surface-variant)',
        strokeOpacity: 0.35,
        strokeWidth: 1.5,
        pointerEvents: 'none',
      }}
    />
  );
}

/** Memoised; the path only changes when an endpoint moves. */
const PlanLinkEdge = memo(PlanLinkEdgeComponent);
export default PlanLinkEdge;
