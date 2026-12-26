'use client';

import type { JSX } from 'react';

import {
  HIERARCHY_DEPTH_PX,
  HIERARCHY_ELBOW_RADIUS_PX,
  HIERARCHY_LEADING_SLOT_PX,
  HIERARCHY_RAIL_STROKE_PX,
  HIERARCHY_SLOT_CENTER_PX,
  type HierarchyPosition,
} from './hierarchy-rails';

/** Props for {@link HierarchyRails}. */
export interface HierarchyRailsProps {
  /** Tree position describing depth, siblings, and continuing ancestor rails. */
  readonly position: HierarchyPosition;
  /** Resolved row height in pixels so the elbow aligns with the row center. */
  readonly rowHeight: number;
}

/** Draw decorative hierarchy rails with the elbow centered on the resolved row height. */
export function HierarchyRails({ position, rowHeight }: HierarchyRailsProps): JSX.Element | null {
  const { depth, ancestorRailContinues, hasChildren, isLastSibling } = position;
  if (depth === 1 && !hasChildren && !ancestorRailContinues.some(Boolean)) return null;
  const targetLeft = (depth - 1) * HIERARCHY_DEPTH_PX;
  const iconCenter = targetLeft + HIERARCHY_SLOT_CENTER_PX;
  const branchY = rowHeight / 2;
  const parentRailX = iconCenter - HIERARCHY_DEPTH_PX;
  const slotTop = (rowHeight - HIERARCHY_LEADING_SLOT_PX) / 2;
  const slotBottom = slotTop + HIERARCHY_LEADING_SLOT_PX;
  return (
    <svg
      aria-hidden="true"
      focusable="false"
      data-testid="hierarchy-rail"
      className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      height={rowHeight}
      width="100%"
    >
      <g
        className="stroke-outline-variant"
        fill="none"
        strokeWidth={HIERARCHY_RAIL_STROKE_PX}
        strokeLinecap="round"
        strokeLinejoin="round"
      >
        {ancestorRailContinues.map((continues, index) =>
          continues ? (
            <line
              key={index}
              data-ancestor-rail={index}
              x1={index * HIERARCHY_DEPTH_PX + HIERARCHY_SLOT_CENTER_PX}
              y1={0}
              x2={index * HIERARCHY_DEPTH_PX + HIERARCHY_SLOT_CENTER_PX}
              y2={rowHeight}
            />
          ) : null,
        )}
        {depth > 1 ? (
          <>
            <line
              x1={parentRailX}
              y1={0}
              x2={parentRailX}
              y2={isLastSibling ? branchY - HIERARCHY_ELBOW_RADIUS_PX : rowHeight}
            />
            <path
              d={`M ${String(parentRailX)} ${String(branchY - HIERARCHY_ELBOW_RADIUS_PX)} Q ${String(parentRailX)} ${String(branchY)} ${String(parentRailX + HIERARCHY_ELBOW_RADIUS_PX)} ${String(branchY)} H ${String(targetLeft)}`}
            />
          </>
        ) : null}
        {hasChildren ? (
          <line x1={iconCenter} y1={slotBottom} x2={iconCenter} y2={rowHeight} />
        ) : null}
      </g>
    </svg>
  );
}
