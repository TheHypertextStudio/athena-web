'use client';

/**
 * `components/plan-canvas/plan-layout` — positioning a plan's cards, containers, and rows.
 *
 * @remarks
 * A plan reads as a board, not as a dependency graph. Ranking projects left to right by their
 * dependencies, the way the Task graph ranks tasks, turns a three-project plan into a frame four
 * columns wide that only fits at half scale, and the first thing a person sees is unreadable.
 *
 * So the board has two orientations. In a landscape host the initiative cards stand in a column on
 * the left and the project containers stack in document order in short columns beside them. In a
 * portrait host the initiative cards stack on top and the containers run down a single column
 * beneath them, indented past a spine: membership links leave the initiative's bottom-left corner,
 * run down the spine, and turn into each container's header from the left, so every link joins
 * its own container instead of crossing the ones above it. A phone shows the whole plan at full
 * scale and the person scrolls it like a page. Either way each container is sized to the task rows
 * it holds, membership links run from the initiative into a container's header, and dependencies run from a container's bottom edge
 * into the next container's top edge, so a sequence still reads as a sequence without spending
 * width on it. The geometry is memoised on structure, so a field edit never moves anything.
 */
import type { Edge, Node } from '@xyflow/react';
import { Position } from '@xyflow/react';
import { useMemo, useRef } from 'react';

import {
  PLAN_EDGE_TYPE,
  PLAN_INITIATIVE_SIZE,
  PLAN_NODE_TYPE,
  PLAN_PROJECT_FOOTER,
  PLAN_PROJECT_HEADER,
  PLAN_PROJECT_PADDING,
  PLAN_PROJECT_WIDTH,
  PLAN_SPINE_INDENT,
  PLAN_SUBTASK_INDENT,
  PLAN_TASK_GAP,
  PLAN_TASK_SIZE,
  miniTaskListHeight,
  type PlanProjectNodeData,
  type PlanTaskNodeData,
} from './plan-nodes';

/** Gap between the initiative column and the first project column. */
const INITIATIVE_GUTTER = 72;
/** Gap between the initiative row and the first container in a portrait board. */
const INITIATIVE_ROW_GUTTER = 40;
/** Gap between project columns. */
const COLUMN_GAP = 56;
/** Vertical gap between stacked containers, and between stacked initiative cards. */
const STACK_GAP = 28;
/**
 * The most containers one column holds before the next column opens. A plan that spans more
 * than one column is also the plan that earns a minimap.
 */
export const PLAN_MAX_PER_COLUMN = 4;

/** Which way the board runs: containers beside the initiative, or beneath it. */
export type PlanOrientation = 'row' | 'column';

/**
 * The container handle a membership link lands on, per orientation. Both land on the header's
 * left edge: in a portrait board the link turns into it off the spine.
 */
export const PLAN_LINK_HANDLE: Record<PlanOrientation, string> = {
  row: 'link',
  column: 'link',
};

/** Overall pixel dimensions of a packed plan layout. */
export interface PlanLayoutBounds {
  readonly width: number;
  readonly height: number;
}

/** A positioned plan. */
export interface PlanLayout {
  readonly nodes: Node[];
  /** The packed extent, for diagnostics and framing. */
  readonly bounds: PlanLayoutBounds;
}

interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The height a container needs. Expanded, that is its rows and, when editable, its Add task row;
 * collapsed, its miniature task list, or the Add task row alone when it has no tasks yet.
 */
export function projectContainerHeight(
  taskCount: number,
  canAddTask: boolean,
  expanded = true,
): number {
  const footer = canAddTask ? PLAN_PROJECT_FOOTER : 0;
  const rows = taskCount * PLAN_TASK_SIZE.height + Math.max(0, taskCount - 1) * PLAN_TASK_GAP;
  const body = expanded
    ? rows + footer
    : miniTaskListHeight(taskCount) + (taskCount === 0 ? footer : 0);
  return PLAN_PROJECT_HEADER + PLAN_PROJECT_PADDING + body + PLAN_PROJECT_PADDING;
}

/** Group task rows under their container, in document order. */
function tasksByProject(nodes: readonly Node[]): Map<string, Node[]> {
  const grouped = new Map<string, Node[]>();
  for (const node of nodes) {
    if (node.type !== PLAN_NODE_TYPE.task || node.parentId === undefined) continue;
    const list = grouped.get(node.parentId) ?? [];
    list.push(node);
    grouped.set(node.parentId, list);
  }
  return grouped;
}

/** How deep a row sits; a node without task data is a feature task. */
function rowDepth(row: Node): number {
  return (row.data as Partial<PlanTaskNodeData>).depth ?? 0;
}

/**
 * The rows a container is sized for: the rows showing while it is expanded (a feature task's
 * hidden subtasks take no room), or the feature tasks its miniature list names while collapsed.
 */
function containerRowCount(rows: readonly Node[], expanded: boolean): number {
  if (expanded) return rows.filter((row) => row.hidden !== true).length;
  return rows.filter((row) => rowDepth(row) === 0).length;
}

/** How many containers each column holds: balanced, and never more than the column cap. */
function rowsPerColumn(count: number, orientation: PlanOrientation): number {
  if (count === 0 || orientation === 'column') return Math.max(1, count);
  const columns = Math.ceil(count / PLAN_MAX_PER_COLUMN);
  return Math.ceil(count / columns);
}

/** Stack the project containers into columns; returns each container's rectangle. */
function stackProjects(
  projects: readonly Node[],
  grouped: ReadonlyMap<string, Node[]>,
  orientation: PlanOrientation,
): { rects: Map<string, Rect>; height: number; width: number } {
  const rects = new Map<string, Rect>();
  const perColumn = rowsPerColumn(projects.length, orientation);
  let columnHeight = 0;
  let tallest = 0;
  projects.forEach((node, index) => {
    const column = Math.floor(index / perColumn);
    const row = index % perColumn;
    if (row === 0) {
      tallest = Math.max(tallest, columnHeight);
      columnHeight = 0;
    }
    const data = node.data as PlanProjectNodeData;
    const height = projectContainerHeight(
      containerRowCount(grouped.get(node.id) ?? [], data.expanded),
      data.canAddTask,
      data.expanded,
    );
    rects.set(node.id, {
      x: column * (PLAN_PROJECT_WIDTH + COLUMN_GAP),
      y: columnHeight,
      width: PLAN_PROJECT_WIDTH,
      height,
    });
    columnHeight += height + STACK_GAP;
  });
  tallest = Math.max(tallest, columnHeight);
  const columns = projects.length === 0 ? 0 : Math.ceil(projects.length / perColumn);
  return {
    rects,
    height: Math.max(0, tallest - STACK_GAP),
    width: columns === 0 ? 0 : columns * PLAN_PROJECT_WIDTH + (columns - 1) * COLUMN_GAP,
  };
}

/** Where the initiative cards and the container stack sit relative to each other. */
function placeBoard(
  initiativeCount: number,
  stack: { width: number; height: number },
  orientation: PlanOrientation,
): {
  initiativeAt: (index: number) => { x: number; y: number };
  stackOrigin: { x: number; y: number };
  bounds: { width: number; height: number };
} {
  const card = PLAN_INITIATIVE_SIZE;
  if (orientation === 'column') {
    // Initiatives stacked on top, flush left; the containers beneath, indented past the spine.
    const columnHeight =
      initiativeCount * card.height + Math.max(0, initiativeCount - 1) * STACK_GAP;
    const stackTop = initiativeCount > 0 ? columnHeight + INITIATIVE_ROW_GUTTER : 0;
    const stackLeft = initiativeCount > 0 && stack.width > 0 ? PLAN_SPINE_INDENT : 0;
    return {
      initiativeAt: (index) => ({ x: 0, y: index * (card.height + STACK_GAP) }),
      stackOrigin: { x: stackLeft, y: stackTop },
      bounds: {
        width: Math.max(card.width, stackLeft + stack.width),
        height: stackTop + stack.height,
      },
    };
  }
  // Initiatives in a column on the left, centred against the stack's height.
  const columnHeight = initiativeCount * card.height + Math.max(0, initiativeCount - 1) * STACK_GAP;
  const height = Math.max(stack.height, columnHeight);
  const stackLeft = initiativeCount > 0 ? card.width + INITIATIVE_GUTTER : 0;
  return {
    initiativeAt: (index) => ({
      x: 0,
      y: (height - columnHeight) / 2 + index * (card.height + STACK_GAP),
    }),
    stackOrigin: { x: stackLeft, y: 0 },
    bounds: { width: stackLeft + stack.width, height },
  };
}

/**
 * Lay out a projected plan.
 *
 * @param nodes - Unpositioned nodes from `projectPlan`, parents first.
 * @param orientation - `row` beside the initiative (landscape) or `column` beneath it (portrait).
 * @returns positioned nodes and the packed extent.
 */
export function layoutPlan(
  nodes: readonly Node[],
  orientation: PlanOrientation = 'row',
): PlanLayout {
  const grouped = tasksByProject(nodes);
  const initiatives = nodes.filter((node) => node.type === PLAN_NODE_TYPE.initiative);
  const projects = nodes.filter((node) => node.type === PLAN_NODE_TYPE.project);
  const stacked = stackProjects(projects, grouped, orientation);
  const board = placeBoard(initiatives.length, stacked, orientation);
  const linkSide = orientation === 'column' ? Position.Bottom : Position.Right;

  const positioned: Node[] = [];
  initiatives.forEach((node, index) => {
    positioned.push({
      ...node,
      position: board.initiativeAt(index),
      style: { ...node.style, ...PLAN_INITIATIVE_SIZE },
      sourcePosition: linkSide,
      targetPosition: Position.Left,
    });
  });
  for (const node of projects) {
    const rect = stacked.rects.get(node.id);
    if (!rect) continue;
    positioned.push({
      ...node,
      position: { x: board.stackOrigin.x + rect.x, y: board.stackOrigin.y + rect.y },
      style: { ...node.style, width: rect.width, height: rect.height },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
    });
  }
  for (const [projectId, rows] of grouped) positioned.push(...placeRows(projectId, rows));
  return { nodes: positioned, bounds: board.bounds };
}

/**
 * Place a container's rows top to bottom. A subtask sits one indent in from its feature task and
 * is that much narrower, so its right edge lines up with every other row's. A hidden row takes no
 * slot; it rests where the next showing row goes.
 */
function placeRows(projectId: string, rows: readonly Node[]): Node[] {
  const inset = (PLAN_PROJECT_WIDTH - PLAN_TASK_SIZE.width) / 2;
  let slot = 0;
  return rows.map((row) => {
    const indent = rowDepth(row) === 0 ? 0 : PLAN_SUBTASK_INDENT;
    const y =
      PLAN_PROJECT_HEADER + PLAN_PROJECT_PADDING + slot * (PLAN_TASK_SIZE.height + PLAN_TASK_GAP);
    if (row.hidden !== true) slot += 1;
    return {
      ...row,
      parentId: projectId,
      position: { x: inset + indent, y },
      style: { ...row.style, height: PLAN_TASK_SIZE.height, width: PLAN_TASK_SIZE.width - indent },
      sourcePosition: Position.Bottom,
      targetPosition: Position.Top,
    };
  });
}

/**
 * Point membership links at the container handle that faces the initiative in this orientation.
 *
 * @param edges - Edges from `projectPlan`.
 * @param orientation - The board's orientation.
 * @returns the same edges, with link edges landing on the header's left or top handle.
 */
export function orientPlanEdges(edges: readonly Edge[], orientation: PlanOrientation): Edge[] {
  const handle = PLAN_LINK_HANDLE[orientation];
  return edges.map((edge) =>
    edge.type === PLAN_EDGE_TYPE.link && edge.sourceHandle === undefined
      ? { ...edge, targetHandle: handle }
      : edge,
  );
}

/** The memo key: structure only, so a field edit never re-packs the board. */
function planStructureKey(nodes: readonly Node[]): string {
  const grouped = tasksByProject(nodes);
  return nodes
    .filter((node) => node.type !== PLAN_NODE_TYPE.task)
    .map((node) => {
      const rows = grouped.get(node.id) ?? [];
      const data = node.data as { canAddTask?: boolean; expanded?: boolean };
      const flags = `${data.canAddTask === true ? 'f' : ''}${data.expanded === false ? 'c' : ''}`;
      const rowKey = rows.map((row) => `${row.id}${row.hidden === true ? '~' : ''}`).join('+');
      return `${node.id}:${node.type ?? ''}:${rowKey}${flags}`;
    })
    .join('|');
}

/**
 * Lay out a plan, re-packing only when its structure or orientation changes.
 *
 * @param nodes - Unpositioned nodes from `projectPlan`.
 * @param epoch - Explicit re-layout counter from the viewport toolbar.
 * @param orientation - The board's orientation, from the host's aspect.
 * @returns positioned nodes and the packed extent.
 */
export function usePlanLayout(
  nodes: readonly Node[],
  epoch: number,
  orientation: PlanOrientation = 'row',
): PlanLayout {
  const structureKey = planStructureKey(nodes);
  // The geometry is memoised on structure and the explicit re-layout epoch; the current node
  // data is re-applied on every render so a renamed or highlighted node updates without moving.
  const latest = useRef(nodes);
  latest.current = nodes;
  const geometry = useMemo(
    () => layoutPlan(latest.current, orientation),
    [structureKey, epoch, orientation],
  );
  return useMemo(() => {
    const byId = new Map(geometry.nodes.map((node) => [node.id, node]));
    return {
      bounds: geometry.bounds,
      nodes: nodes
        .map((node) => {
          const placed = byId.get(node.id);
          return placed ? { ...placed, data: node.data } : null;
        })
        .filter((node): node is Node => node !== null),
    };
  }, [geometry, nodes]);
}
