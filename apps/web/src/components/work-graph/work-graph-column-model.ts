/**
 * The work graph as one column, for a narrow screen.
 *
 * @remarks
 * A map shrunk to a phone's width cannot be read, so a phone shows one zoom level at a time from top
 * to bottom, in dependency order. Lines beside the rows show what blocks what. Everything here is
 * pure: heights are worked out from the text, so the lines need no measuring.
 */
import { dependencyOrder, type GraphLink, LinkIndex } from '@docket/work/work-graph-arrange';
import { GraphRelations, type MapTask } from '@docket/work/work-graph-map';

import type { ZoomLevel } from './work-graph-camera';
import type { WorkGraphModel } from './work-graph-model';

/** A zoom level the column can show. Details open in a panel instead. */
export type ColumnLevel = Exclude<ZoomLevel, 'details'>;

/** One row: a group, a container or a Task. */
export interface ColumnRow {
  readonly id: string;
  /** How many Tasks this subtask sits under. */
  readonly depth: number;
}

/** A run of rows under one heading. */
export interface ColumnSection {
  /** The box that holds the rows, or null when nothing does. */
  readonly boxId: string | null;
  readonly rows: readonly ColumnRow[];
  /** Dependencies between rows of this section. */
  readonly links: readonly GraphLink[];
}

/** The levels a graph has on a narrow screen. */
export function columnLevels(model: WorkGraphModel): readonly ColumnLevel[] {
  const grouped = model.map.containers.some((container) => container.groupId !== null);
  return grouped ? ['groups', 'containers', 'tasks'] : ['containers', 'tasks'];
}

function boxSection(boxId: string | null, ids: readonly string[], links: LinkIndex): ColumnSection {
  const inside = links.among(ids);
  const rows = dependencyOrder(ids, inside).map((id) => ({ id, depth: 0 }));
  return { boxId, rows, links: inside };
}

/** A container's Tasks, each followed by its subtasks. */
function taskSection(
  boxId: string,
  relations: GraphRelations,
  taskLinks: LinkIndex,
): ColumnSection {
  const rows: ColumnRow[] = [];
  const add = (tasks: readonly MapTask[], links: LinkIndex, depth: number): void => {
    const byId = new Map(tasks.map((task) => [task.id, task]));
    const ids = [...byId.keys()];
    for (const id of dependencyOrder(ids, links.among(ids))) {
      rows.push({ id, depth });
      add(relations.children.get(id) ?? [], taskLinks, depth + 1);
    }
  };
  add(relations.roots.get(boxId) ?? [], relations.between.tasks, 0);
  return {
    boxId,
    rows,
    links: taskLinks.among(rows.map((row) => row.id)),
  };
}

/**
 * Divide the graph into headed runs of rows for one zoom level.
 *
 * @param model - The work to show.
 * @param level - What each row is.
 */
export function columnSections(
  model: WorkGraphModel,
  level: ColumnLevel,
): readonly ColumnSection[] {
  const relations = new GraphRelations(model.map);
  const groups = dependencyOrder([...relations.containersByGroup.keys()], relations.groupLinks);
  if (level === 'groups') return [boxSection(null, groups, relations.between.groups)];
  const free = model.map.containers
    .filter((container) => container.groupId === null)
    .map((container) => container.id);
  const sections = [
    ...groups.map((id) => {
      const inside = (relations.containersByGroup.get(id) ?? []).map((item) => item.id);
      return boxSection(id, inside, relations.between.containers);
    }),
    ...(free.length === 0 ? [] : [boxSection(null, free, relations.between.containers)]),
  ];
  if (level === 'containers') return sections;
  const taskLinks = new LinkIndex(model.map.taskLinks);
  return sections.flatMap((section) =>
    section.rows.map((row) => taskSection(row.id, relations, taskLinks)),
  );
}

/** A row's place in its section, in pixels. */
export interface PlacedRow extends ColumnRow {
  readonly top: number;
  readonly height: number;
}

/** A dependency line beside the rows. */
export interface SideLine {
  readonly key: string;
  readonly from: string;
  readonly to: string;
  /** Which track it runs in. Zero is closest to the rows. */
  readonly track: number;
  readonly startY: number;
  readonly endY: number;
}

/** A section with every row and line in place. */
export interface PlacedSection {
  readonly rows: readonly PlacedRow[];
  readonly lines: readonly SideLine[];
  readonly tracks: number;
  readonly height: number;
}

/** More tracks than this would leave too little width for the words. */
const MOST_TRACKS = 5;

/** Give each line the closest free track, shortest lines first, so that lines cross little. */
function assignTracks(lines: readonly Omit<SideLine, 'track'>[]): SideLine[] {
  const tracks: (readonly [number, number])[][] = [];
  const length = (line: Omit<SideLine, 'track'>) => Math.abs(line.endY - line.startY);
  return [...lines]
    .sort((left, right) => length(left) - length(right))
    .flatMap((line) => {
      const low = Math.min(line.startY, line.endY);
      const high = Math.max(line.startY, line.endY);
      let track = tracks.findIndex((used) =>
        used.every(([start, end]) => high <= start || low >= end),
      );
      if (track === -1) track = tracks.push([]) - 1;
      if (track >= MOST_TRACKS) return [];
      tracks[track]?.push([low, high]);
      return [{ ...line, track }];
    });
}

/**
 * Stack a section's rows and run its lines beside them.
 *
 * @param section - The section.
 * @param heightOf - A row's height in pixels.
 */
export function placeSection(
  section: ColumnSection,
  heightOf: (row: ColumnRow) => number,
): PlacedSection {
  let top = 0;
  const rows = section.rows.map((row) => {
    const placed = { ...row, top, height: heightOf(row) };
    top += placed.height;
    return placed;
  });
  const middle = new Map(rows.map((row) => [row.id, row.top + row.height / 2]));
  const lines = assignTracks(
    section.links.map(({ from, to }) => ({
      key: `${from}>${to}`,
      from,
      to,
      // Leave below the middle and arrive above it, so a row's own two lines stay apart.
      startY: (middle.get(from) ?? 0) + 4,
      endY: (middle.get(to) ?? 0) - 4,
    })),
  );
  const tracks = lines.reduce((most, line) => Math.max(most, line.track + 1), 0);
  return { rows, lines, tracks, height: top };
}
