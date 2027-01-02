/** Fill the width of a container with its Tasks, so that no side of it is left empty. */
import {
  type Arranged,
  arrangeBoxes,
  type GraphBox,
  type GraphLink,
  type GraphPoint,
} from './work-graph-arrange';

/** The narrowest a Task is drawn, which holds a title and its facts. */
const NARROWEST_TASK = 440;

/** Space between Tasks. Across is wide enough for a line and its arrow. */
export const TASK_GAPS = { gapX: 74, gapY: 26 } as const;

/** The width inside a roomy container: three Tasks side by side. */
export const CONTAINER_WIDTH = 3 * 480 + 2 * TASK_GAPS.gapY;

/** What {@link fillColumns} arranges. */
export interface ColumnInput<Box extends GraphBox> {
  readonly ids: readonly string[];
  readonly links: readonly GraphLink[];
  /** Build a Task with its subtasks at a width. Its height does not depend on the width. */
  readonly build: (id: string, width: number) => Box;
}

/** Tasks at the width they were given, and where each one goes. */
export interface Columns<Box extends GraphBox> {
  readonly boxes: readonly Box[];
  readonly arranged: Arranged;
}

/**
 * Place a container's Tasks so that they reach from one side of it to the other.
 *
 * @remarks
 * Tasks that wait on each other run left to right. The rest go under them in up to three columns,
 * each as wide as there is room for.
 */
export function fillColumns<Box extends GraphBox>(input: ColumnInput<Box>): Columns<Box> {
  const linkedIds = new Set(input.links.flatMap((link) => [link.from, link.to]));
  const linked = input.ids.filter((id) => linkedIds.has(id));
  const loose = input.ids.filter((id) => !linkedIds.has(id));
  const chains = inChains(linked, input);
  if (loose.length === 0) return chains;
  const width = Math.max(CONTAINER_WIDTH, chains.arranged.width);
  const most = Math.floor((width + TASK_GAPS.gapY) / (NARROWEST_TASK + TASK_GAPS.gapY));
  const { count, spots, height } = bestColumns(
    loose.map((id) => input.build(id, NARROWEST_TASK)),
    most,
  );
  const each = columnWidth(width, count, TASK_GAPS.gapY);
  const top = linked.length === 0 ? 0 : chains.arranged.height + TASK_GAPS.gapY;
  const at = new Map<string, GraphPoint>(chains.arranged.at);
  for (const spot of spots) {
    at.set(spot.id, { x: spot.column * (each + TASK_GAPS.gapY), y: top + spot.y });
  }
  return {
    boxes: [...chains.boxes, ...loose.map((id) => input.build(id, each))],
    arranged: { ...chains.arranged, width, height: top + height, at },
  };
}

const columnWidth = (width: number, count: number, gap: number): number =>
  (width - gap * (count - 1)) / count;

/** Put each box in the shortest column so far, which keeps the order and leaves the fewest gaps. */
function intoColumns(boxes: readonly GraphBox[], count: number) {
  const ends = Array.from({ length: count }, () => 0);
  const spots = boxes.map((box) => {
    const y = Math.min(...ends);
    const column = ends.indexOf(y);
    ends[column] = y + box.height + TASK_GAPS.gapY;
    return { id: box.id, column, y };
  });
  return { spots, height: Math.max(...ends) - TASK_GAPS.gapY };
}

/** The fewest columns that give the lowest result, so that the last column is never left empty. */
function bestColumns(boxes: readonly GraphBox[], most: number) {
  let best = { count: 1, ...intoColumns(boxes, 1) };
  for (let count = 2; count <= Math.min(most, boxes.length); count += 1) {
    const tried = intoColumns(boxes, count);
    if (tried.height < best.height) best = { count, ...tried };
  }
  return best;
}

/** Place linked Tasks by their lines, each wide enough that the longest chain fills the width. */
function inChains<Box extends GraphBox>(
  ids: readonly string[],
  { build, links }: ColumnInput<Box>,
): Columns<Box> {
  const arrange = (width: number): Columns<Box> => {
    const boxes = ids.map((id) => build(id, width));
    return { boxes, arranged: arrangeBoxes(boxes, links, TASK_GAPS) };
  };
  const narrow = arrange(NARROWEST_TASK);
  const steps = new Set([...narrow.arranged.at.values()].map(({ x }) => Math.round(x))).size;
  const width = columnWidth(CONTAINER_WIDTH, steps, TASK_GAPS.gapX);
  return width > NARROWEST_TASK ? arrange(width) : narrow;
}
