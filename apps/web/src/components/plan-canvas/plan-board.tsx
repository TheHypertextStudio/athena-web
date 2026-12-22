'use client';

/**
 * `components/plan-canvas/plan-board` — the canvas a plan is drawn on.
 *
 * @remarks
 * A thin composition over the shared `Canvas`: the plan's node and edge renderers, its dot grid,
 * a frame anchored to the board's left edge and kept clear of the floating chrome, and the start
 * overlay while there is no board to read. Everything it does on a gesture comes in as a callback.
 */
import {
  type Edge,
  type Node,
  type OnNodeDrag,
  type ReactFlowInstance,
  ViewportPortal,
} from '@xyflow/react';
import { type JSX, useMemo } from 'react';
import { Surface, Text } from '@docket/ui/primitives';
import CanvasOverlayPanel from '@/components/canvas/canvas-overlay-panel';

import Canvas from '@/components/canvas/canvas';
import type { CanvasOverlayInsets } from '@/components/canvas/canvas-viewport-insets';
import DependencyEdge from '@/components/canvas/dependency-edge';

import PlanInitiativeNode from './plan-initiative-node';
import { PLAN_MAX_PER_COLUMN } from './plan-layout';
import PlanLinkEdge from './plan-link-edge';
import { PLAN_EDGE_TYPE, PLAN_NODE_TYPE } from './plan-nodes';
import { PlanStartOverlay } from './plan-panel-overlays';
import { PLAN_DOT_GRID, type PlanStartState, nodeColor } from './plan-panel-support';
import PlanProjectNode from './plan-project-node';
import PlanTaskNode from './plan-task-node';
import type { PlanSearchView } from './use-plan-view';

/** The registered node renderers. */
const NODE_TYPES = {
  [PLAN_NODE_TYPE.initiative]: PlanInitiativeNode,
  [PLAN_NODE_TYPE.project]: PlanProjectNode,
  [PLAN_NODE_TYPE.task]: PlanTaskNode,
};

/** The registered edge renderers: the shared dependency edge and the quiet membership link. */
const EDGE_TYPES = {
  [PLAN_EDGE_TYPE.dependency]: DependencyEdge,
  [PLAN_EDGE_TYPE.link]: PlanLinkEdge,
};

/** Props for {@link PlanBoard}. */
export interface PlanBoardProps {
  readonly nodes: Node[];
  readonly edges: Edge[];
  readonly canEdit: boolean;
  readonly insets: CanvasOverlayInsets;
  readonly layoutReady: boolean;
  /** How many containers the board holds; past one column it earns a minimap. */
  readonly projectCount: number;
  readonly search: PlanSearchView;
  readonly startState: PlanStartState;
  readonly onAddProject: (() => void) | null;
  readonly onSelectionChange: (ids: readonly string[]) => void;
  readonly onSelectNode: (ref: string | null) => void;
  readonly onNavigate: (ref: string) => void;
  readonly onConnectEdge: (source: string, target: string) => void;
  readonly onDeleteEdge: (edge: Edge) => void;
  readonly onNodeDragStop: OnNodeDrag;
  readonly onInit: (instance: ReactFlowInstance) => void;
  readonly onRelayout: () => void;
  readonly bottomNotice: JSX.Element | undefined;
}

/** A rectangle in flow coordinates. */
interface FlowRect {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Room around the cards for their shadows, small enough to stay clear of the canvas controls below. */
const CARD_SHADOW = 5;

/**
 * The box around the board's outcome cards and project containers and their shadows, in flow coordinates.
 *
 * @remarks
 * Task rows are children of their container and sit inside it, so the top-level nodes alone span
 * the outcome-to-projects column. Sizes come from the layout's `style`, which is set before React
 * Flow measures anything, so the box is right on the first paint.
 *
 * @param nodes - The positioned plan nodes.
 * @returns the bounding box, or `null` while the board has no sized top-level node.
 */
export function planSpineRect(nodes: readonly Node[]): FlowRect | null {
  let left = Infinity;
  let top = Infinity;
  let right = -Infinity;
  let bottom = -Infinity;
  for (const node of nodes) {
    if (node.parentId !== undefined) continue;
    const width = Number(node.style?.width ?? node.width ?? 0);
    const height = Number(node.style?.height ?? node.height ?? 0);
    if (!(width > 0 && height > 0)) continue;
    left = Math.min(left, node.position.x);
    top = Math.min(top, node.position.y);
    right = Math.max(right, node.position.x + width);
    bottom = Math.max(bottom, node.position.y + height);
  }
  if (left === Infinity) return null;
  return {
    x: left - CARD_SHADOW,
    y: top - CARD_SHADOW,
    width: right - left + 2 * CARD_SHADOW,
    height: bottom - top + 2 * CARD_SHADOW,
  };
}

/** Props for {@link PlanSpineFrame}. */
interface PlanSpineFrameProps {
  readonly nodes: readonly Node[];
}

/**
 * An empty box over the outcome and its projects that moves and scales with the board.
 *
 * @remarks
 * React Flow positions every node on its own, so no element holds just the outcome and its
 * projects. Release captures crop to that column, and this box gives them one element to find.
 * It draws nothing and takes no pointer input.
 */
function PlanSpineFrame({ nodes }: PlanSpineFrameProps): JSX.Element | null {
  const rect = useMemo(() => planSpineRect(nodes), [nodes]);
  if (rect === null) return null;
  return (
    <ViewportPortal>
      <div
        aria-hidden="true"
        data-collateral-part="plan-spine"
        className="pointer-events-none absolute"
        style={{
          transform: `translate(${String(rect.x)}px, ${String(rect.y)}px)`,
          width: rect.width,
          height: rect.height,
        }}
      />
    </ViewportPortal>
  );
}

/** The plan's canvas. */
export function PlanBoard(props: PlanBoardProps): JSX.Element {
  return (
    <Canvas
      nodes={props.nodes}
      edges={props.edges}
      nodeTypes={NODE_TYPES}
      edgeTypes={EDGE_TYPES}
      density="full"
      disableLayout
      layoutReady={props.layoutReady}
      overlayInsets={props.insets}
      frameAnchor="start"
      dotGrid={PLAN_DOT_GRID}
      onSelectionChange={props.onSelectionChange}
      interactive={props.canEdit}
      highlightChains={false}
      highlightIds={props.search.highlightIds}
      nodeColor={nodeColor}
      minimap={props.projectCount > PLAN_MAX_PER_COLUMN}
      focusOn={props.search.focusOn}
      onSelectNode={props.onSelectNode}
      onNavigate={props.onNavigate}
      onConnectEdge={props.onConnectEdge}
      onDeleteEdge={props.onDeleteEdge}
      onNodeDragStop={props.onNodeDragStop}
      onInit={props.onInit}
      onRelayout={props.onRelayout}
      bottomNotice={props.bottomNotice}
    >
      <PlanSpineFrame nodes={props.nodes} />
      {props.search.focusOn?.length === 0 ? (
        <CanvasOverlayPanel position="top-center" className="!top-1/2 !-translate-y-1/2">
          <Surface tone="card" pad="comfortable" shape="medium" role="status">
            <Text as="h3" token="title-medium">
              No matching work
            </Text>
            <Text as="p" token="body-medium" tone="muted" className="mt-1">
              Try searching for another name.
            </Text>
          </Surface>
        </CanvasOverlayPanel>
      ) : (
        <PlanStartOverlay state={props.startState} onAddProject={props.onAddProject} />
      )}
    </Canvas>
  );
}
