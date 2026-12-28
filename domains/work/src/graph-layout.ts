/** Component-aware layout for measured top-level canvas objects. */
import dagre from 'dagre';

/** Direction of ranked dependency flow. */
export type LayoutDirection = 'LR' | 'TB';

/** Use the runtime's monotonic clock without requiring browser or Node globals in work contracts. */
function layoutNow(): number {
  const clock = Reflect.get(globalThis, 'performance') as { now?: () => number } | undefined;
  return typeof clock?.now === 'function' ? clock.now() : Date.now();
}

/** Canvas units kept clear between packed components, horizontally and vertically. */
export const COMPONENT_GAP = 96;

/** A top-level object and the rectangle its host-specific renderer needs. */
export interface MeasuredGraphNode {
  /** Stable object id. */
  readonly id: string;
  /** Rendered width in canvas units. */
  readonly width: number;
  /** Rendered height in canvas units. */
  readonly height: number;
}

/** A dependency after any nested endpoints have been projected to top-level objects. */
export interface ProjectedGraphEdge {
  /** Top-level source id. */
  readonly source: string;
  /** Top-level target id. */
  readonly target: string;
}

/** A positioned rectangle. */
export interface GraphLayoutRect {
  /** Left edge in canvas units. */
  readonly x: number;
  /** Top edge in canvas units. */
  readonly y: number;
  /** Rectangle width in canvas units. */
  readonly width: number;
  /** Rectangle height in canvas units. */
  readonly height: number;
}

/** A canvas point. */
export interface GraphLayoutPoint {
  /** Horizontal canvas coordinate. */
  readonly x: number;
  /** Vertical canvas coordinate. */
  readonly y: number;
}

/** One weakly connected component in stable source order. */
export interface GraphLayoutComponent {
  /** Member ids in stable source order. */
  readonly nodeIds: readonly string[];
  /** Packed component bounds. */
  readonly bounds: GraphLayoutRect;
  /** The first member in source order; the component's identity across incremental layouts. */
  readonly anchorId: string;
  /** Direction plus the sorted induced edges, so an unchanged component can reuse its geometry. */
  readonly edgeSignature: string;
  /** Member positions relative to the component's own origin. */
  readonly localPositions: ReadonlyMap<string, GraphLayoutPoint>;
}

/** The row packing a layout settled on, kept so an incremental layout can hold it fixed. */
export interface GraphLayoutPacking {
  /** Components per packed row. */
  readonly perRow: number;
  /** Component anchor ids in packed order. */
  readonly order: readonly string[];
}

/** The largest component and the root to anchor when it cannot fit at readable zoom. */
export interface GraphLayoutPrimary {
  /** Member ids of the largest component. */
  readonly nodeIds: readonly string[];
  /** The best-connected member, or null for an empty graph. */
  readonly anchorNodeId: string | null;
  /** Packed bounds of the largest component, or the whole graph when it is empty. */
  readonly bounds: GraphLayoutRect;
}

/** Inputs that change component layout. */
export interface GraphLayoutOptions {
  /** Dagre rank direction within each component. */
  readonly direction: LayoutDirection;
  /** Coarse viewport aspect ratio used to choose a packing. */
  readonly aspectRatio: number;
}

/** Development measurements exposed for profiling and regression checks. */
export interface GraphLayoutDiagnostics {
  /** Number of measured top-level objects. */
  readonly nodeCount: number;
  /** Number of weakly connected components. */
  readonly componentCount: number;
  /** Pure layout duration in milliseconds. */
  readonly durationMs: number;
  /** Bounds of the packed graph. */
  readonly bounds: GraphLayoutRect;
  /** Fraction of the packed bounds occupied by component rectangles. */
  readonly packingDensity: number;
}

/** Top-left canvas coordinates for one measured object. */
export interface GraphLayoutPosition {
  readonly x: number;
  readonly y: number;
}

/** Output of the shared pure layout boundary. */
export interface GraphLayoutResult {
  /** Top-left position for each measured object. */
  readonly positions: ReadonlyMap<string, GraphLayoutPosition>;
  /** Weak components after packing. */
  readonly components: readonly GraphLayoutComponent[];
  /** Whole-graph bounds. */
  readonly bounds: GraphLayoutRect;
  /** Largest component and the root to anchor when it cannot fit at readable zoom. */
  readonly primary: GraphLayoutPrimary;
  /** Timing and packing diagnostics. */
  readonly diagnostics: GraphLayoutDiagnostics;
  /** The row packing this result used. */
  readonly packing: GraphLayoutPacking;
}

/** Reduce resize churn to portrait, square, or landscape packing targets. */
export function coarseGraphAspectRatio(aspectRatio: number): number {
  if (aspectRatio < 0.8) return 3 / 4;
  if (aspectRatio > 1.25) return 16 / 9;
  return 1;
}

/** Build the memo key for layout-relevant structure and ignore application properties. */
export function graphLayoutStructureKey(
  nodes: readonly MeasuredGraphNode[],
  edges: readonly ProjectedGraphEdge[],
  direction: LayoutDirection,
  aspectRatio: number,
): string {
  return `${direction}|${coarseGraphAspectRatio(aspectRatio)}|${nodes
    .map((node) => `${node.id}:${node.width}x${node.height}`)
    .join(',')}|${edges.map((edge) => `${edge.source}>${edge.target}`).join(',')}`;
}

/** Project dependency endpoints to top-level objects and discard duplicates and self-edges. */
export function projectGraphEdges(
  edges: readonly ProjectedGraphEdge[],
  topLevelByNode: ReadonlyMap<string, string>,
): ProjectedGraphEdge[] {
  const projected: ProjectedGraphEdge[] = [];
  const seen = new Set<string>();
  for (const edge of edges) {
    const source = topLevelByNode.get(edge.source);
    const target = topLevelByNode.get(edge.target);
    if (source === undefined || target === undefined || source === target) continue;
    const key = `${source}>${target}`;
    if (seen.has(key)) continue;
    seen.add(key);
    projected.push({ source, target });
  }
  return projected;
}

/** A component's induced edges and the comparable signature they produce. */
export interface ComponentEdges {
  /** Edges with both endpoints inside the component, in source order. */
  readonly induced: readonly ProjectedGraphEdge[];
  /** Rank direction plus the sorted induced edges, so an unchanged component can reuse geometry. */
  readonly signature: string;
}

/**
 * Bucket every edge into the component that holds both its endpoints, in one pass over the edges.
 *
 * @param components - Member ids of each component; a node belongs to one component at most.
 * @param edges - Projected edges; an edge that spans two components belongs to neither.
 * @param direction - The rank direction the signature is prefixed with.
 * @returns one entry per component, in the order given.
 */
export function componentEdgesOf(
  components: readonly (readonly string[])[],
  edges: readonly ProjectedGraphEdge[],
  direction: LayoutDirection,
): ComponentEdges[] {
  const owner = new Map<string, number>();
  components.forEach((nodeIds, index) => {
    for (const id of nodeIds) owner.set(id, index);
  });
  const buckets = components.map(() => [] as ProjectedGraphEdge[]);
  for (const edge of edges) {
    const index = owner.get(edge.source);
    if (index === undefined || index !== owner.get(edge.target)) continue;
    buckets[index]?.push(edge);
  }
  return buckets.map((induced) => ({
    induced,
    signature: `${direction}|${induced
      .map((edge) => `${edge.source}>${edge.target}`)
      .sort()
      .join(',')}`,
  }));
}

/** The measured objects behind a list of ids, skipping ids with no measurement. */
export function membersOf(
  nodeIds: readonly string[],
  byId: ReadonlyMap<string, MeasuredGraphNode>,
): MeasuredGraphNode[] {
  return nodeIds.flatMap((id) => {
    const node = byId.get(id);
    return node === undefined ? [] : [node];
  });
}

function connectedMembers(
  root: string,
  adjacent: ReadonlyMap<string, readonly string[]>,
  visited: Set<string>,
): Set<string> {
  const pending = [root],
    members = new Set<string>();
  visited.add(root);
  while (pending.length) {
    const current = pending.shift();
    if (current === undefined) continue;
    members.add(current);
    for (const neighbor of adjacent.get(current) ?? []) {
      if (visited.has(neighbor)) continue;
      visited.add(neighbor);
      pending.push(neighbor);
    }
  }
  return members;
}

/** Find weak components while preserving node source order. */
export function weakComponents(
  nodes: readonly MeasuredGraphNode[],
  edges: readonly ProjectedGraphEdge[],
): string[][] {
  const ids = new Set(nodes.map(({ id }) => id));
  const adjacent = new Map(nodes.map(({ id }) => [id, [] as string[]]));
  for (const edge of edges) {
    if (!ids.has(edge.source) || !ids.has(edge.target)) continue;
    adjacent.get(edge.source)?.push(edge.target);
    adjacent.get(edge.target)?.push(edge.source);
  }
  const visited = new Set<string>();
  const components: string[][] = [];
  for (const node of nodes) {
    if (visited.has(node.id)) continue;
    const members = connectedMembers(node.id, adjacent, visited);
    components.push(nodes.filter(({ id }) => members.has(id)).map(({ id }) => id));
  }
  return components;
}

/** One component laid out on its own, with its origin normalized to zero. */
export interface LocalComponent {
  /** Member ids in stable source order. */
  readonly nodeIds: readonly string[];
  /** Member positions relative to the component origin. */
  readonly positions: ReadonlyMap<string, GraphLayoutPoint>;
  /** Component width in canvas units. */
  readonly width: number;
  /** Component height in canvas units. */
  readonly height: number;
}

/** Component origins from one fixed-row walk and the bounds they span. */
export interface PackedRows {
  /** Top-left origin of each component, in the order given. */
  readonly origins: readonly GraphLayoutPoint[];
  /** Width of the widest row. */
  readonly width: number;
  /** Height of all rows plus the gaps between them. */
  readonly height: number;
}

/** Occupied fraction of a packed rectangle; an empty rectangle has none. */
function densityOf(occupiedArea: number, width: number, height: number): number {
  const area = width * height;
  return area === 0 ? 0 : occupiedArea / area;
}

/**
 * Walk rows holding `perRow` components each, separated by {@link COMPONENT_GAP}.
 *
 * @param components - Component sizes in packed order.
 * @param perRow - Components per row.
 */
export function packRows(components: readonly LocalComponent[], perRow: number): PackedRows {
  const origins: GraphLayoutPoint[] = [];
  let y = 0;
  let width = 0;
  for (let start = 0; start < components.length; start += perRow) {
    const row = components.slice(start, start + perRow);
    let x = 0;
    let rowHeight = 0;
    for (const component of row) {
      origins.push({ x, y });
      x += component.width + COMPONENT_GAP;
      rowHeight = Math.max(rowHeight, component.height);
    }
    width = Math.max(width, x - COMPONENT_GAP);
    y += rowHeight + COMPONENT_GAP;
  }
  return { origins, width: Math.max(width, 0), height: Math.max(y - COMPONENT_GAP, 0) };
}

interface ScoredPacking extends PackedRows {
  readonly perRow: number;
}

/** Score every stable row packing by wasted area and distance from the viewport aspect. */
function packComponents(
  components: readonly LocalComponent[],
  targetAspectRatio: number,
): ScoredPacking {
  if (components.length === 0) return { origins: [], width: 0, height: 0, perRow: 0 };
  const occupiedArea = components.reduce(
    (area, component) => area + component.width * component.height,
    0,
  );
  let best: (ScoredPacking & { readonly score: number }) | null = null;
  for (let perRow = 1; perRow <= components.length; perRow += 1) {
    const rows = packRows(components, perRow);
    const density = densityOf(occupiedArea, rows.width, rows.height);
    const aspect = rows.height === 0 ? targetAspectRatio : rows.width / rows.height;
    const aspectError = Math.abs(Math.log(aspect / Math.max(targetAspectRatio, 0.1)));
    const score = 1 - density + aspectError;
    if (best === null || score < best.score) best = { ...rows, perRow, score };
  }
  return best ?? { origins: [], width: 0, height: 0, perRow: 0 };
}

/** Run Dagre over one component and normalize its origin to zero. */
export function layoutComponent(
  members: readonly MeasuredGraphNode[],
  edges: readonly ProjectedGraphEdge[],
  direction: LayoutDirection,
): LocalComponent {
  const only = members[0];
  if (members.length === 1 && only !== undefined) {
    return {
      nodeIds: [only.id],
      positions: new Map([[only.id, { x: 0, y: 0 }]]),
      width: only.width,
      height: only.height,
    };
  }
  const ids = new Set(members.map(({ id }) => id));
  const graph = new dagre.graphlib.Graph();
  graph.setGraph({ rankdir: direction, nodesep: 36, ranksep: 96 });
  graph.setDefaultEdgeLabel(() => ({}));
  for (const member of members) graph.setNode(member.id, member);
  for (const edge of edges) {
    if (ids.has(edge.source) && ids.has(edge.target)) graph.setEdge(edge.source, edge.target);
  }
  dagre.layout(graph);

  let minX = Number.POSITIVE_INFINITY;
  let minY = Number.POSITIVE_INFINITY;
  let maxX = Number.NEGATIVE_INFINITY;
  let maxY = Number.NEGATIVE_INFINITY;
  const raw = new Map<string, { x: number; y: number }>();
  for (const member of members) {
    const point = graph.node(member.id);
    const x = point.x - member.width / 2;
    const y = point.y - member.height / 2;
    raw.set(member.id, { x, y });
    minX = Math.min(minX, x);
    minY = Math.min(minY, y);
    maxX = Math.max(maxX, x + member.width);
    maxY = Math.max(maxY, y + member.height);
  }
  return {
    nodeIds: members.map(({ id }) => id),
    positions: new Map(
      [...raw].map(([id, position]) => [id, { x: position.x - minX, y: position.y - minY }]),
    ),
    width: maxX - minX,
    height: maxY - minY,
  };
}

/**
 * Pick the largest component and its best-connected member as the readable-zoom anchor.
 *
 * @param components - Packed components.
 * @param edges - Projected edges; degree within the largest component picks the anchor.
 * @param bounds - Whole-graph bounds, used when the graph is empty.
 */
export function primaryComponentOf(
  components: readonly GraphLayoutComponent[],
  edges: readonly ProjectedGraphEdge[],
  bounds: GraphLayoutRect,
): GraphLayoutPrimary {
  const primary = components.reduce<GraphLayoutComponent | undefined>(
    (largest, component) =>
      largest === undefined || component.nodeIds.length > largest.nodeIds.length
        ? component
        : largest,
    undefined,
  ) ?? { nodeIds: [], bounds };
  const primaryIds = new Set(primary.nodeIds);
  const degree = new Map(primary.nodeIds.map((id) => [id, 0]));
  for (const edge of edges) {
    if (!primaryIds.has(edge.source) || !primaryIds.has(edge.target)) continue;
    degree.set(edge.source, (degree.get(edge.source) ?? 0) + 1);
    degree.set(edge.target, (degree.get(edge.target) ?? 0) + 1);
  }
  const anchorNodeId = primary.nodeIds.reduce<string | null>((best, id) => {
    if (best === null) return id;
    return (degree.get(id) ?? 0) > (degree.get(best) ?? 0) ? id : best;
  }, null);
  return { nodeIds: primary.nodeIds, anchorNodeId, bounds: primary.bounds };
}

/** A component laid out on its own, with the identity a layout result records for it. */
export interface StagedLayoutComponent {
  /** The component's own geometry. */
  readonly local: LocalComponent;
  /** The first member in source order. */
  readonly anchorId: string;
  /** Direction plus the sorted induced edges. */
  readonly edgeSignature: string;
}

/** Everything {@link assembleLayoutResult} needs to turn packed components into a result. */
export interface LayoutAssembly {
  /** Number of measured top-level objects. */
  readonly nodeCount: number;
  /** Components in packed order. */
  readonly staged: readonly StagedLayoutComponent[];
  /** The row packing that positioned `staged`. */
  readonly packed: PackedRows;
  /** Components per packed row. */
  readonly perRow: number;
  /** Projected edges; degree within the largest component picks the readable-zoom anchor. */
  readonly edges: readonly ProjectedGraphEdge[];
  /** `layoutNow()` when the layout began. */
  readonly startedAt: number;
}

/** Place each staged component at its packed origin and gather positions, bounds, and diagnostics. */
export function assembleLayoutResult(assembly: LayoutAssembly): GraphLayoutResult {
  const { staged, packed, perRow, edges } = assembly;
  const positions = new Map<string, GraphLayoutPoint>();
  const components = staged.map(({ local, anchorId, edgeSignature }, index) => {
    const origin = packed.origins[index] ?? { x: 0, y: 0 };
    for (const [id, position] of local.positions) {
      positions.set(id, { x: position.x + origin.x, y: position.y + origin.y });
    }
    return {
      nodeIds: local.nodeIds,
      bounds: { x: origin.x, y: origin.y, width: local.width, height: local.height },
      anchorId,
      edgeSignature,
      localPositions: local.positions,
    };
  });
  const bounds = { x: 0, y: 0, width: packed.width, height: packed.height };
  const occupiedArea = staged.reduce((area, { local }) => area + local.width * local.height, 0);
  return {
    positions,
    components,
    bounds,
    primary: primaryComponentOf(components, edges, bounds),
    diagnostics: {
      nodeCount: assembly.nodeCount,
      componentCount: components.length,
      durationMs: layoutNow() - assembly.startedAt,
      bounds,
      packingDensity: densityOf(occupiedArea, packed.width, packed.height),
    },
    packing: { perRow, order: components.map(({ anchorId }) => anchorId) },
  };
}

/** Lay out measured objects as independent weak components. */
export function layoutMeasuredGraph(
  nodes: readonly MeasuredGraphNode[],
  edges: readonly ProjectedGraphEdge[],
  options: GraphLayoutOptions,
): GraphLayoutResult {
  const startedAt = layoutNow();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const components = weakComponents(nodes, edges);
  const componentEdges = componentEdgesOf(components, edges, options.direction);
  const staged = components.map((nodeIds, index): StagedLayoutComponent => {
    const { induced, signature } = componentEdges[index] ?? { induced: [], signature: '' };
    return {
      local: layoutComponent(membersOf(nodeIds, byId), induced, options.direction),
      anchorId: nodeIds[0] ?? '',
      edgeSignature: signature,
    };
  });
  const packed = packComponents(
    staged.map(({ local }) => local),
    coarseGraphAspectRatio(options.aspectRatio),
  );
  const result = assembleLayoutResult({
    nodeCount: nodes.length,
    staged,
    packed,
    perRow: packed.perRow,
    edges,
    startedAt,
  });
  return result;
}
