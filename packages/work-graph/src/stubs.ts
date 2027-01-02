/**
 * A selected Task's direct links that are out of view: each is named at the edge, toward where it
 * is, and picking the name goes there. No line is drawn across the canvas to reach it.
 */
import type { MapItem } from '@docket/work/work-graph-map';

import type { Insets } from './camera';
import type { LabelView } from './labels';
import type { ScreenRect } from './lines';
import { openBlockers } from './model';

/** One name at the edge. */
export interface Stub extends ScreenRect {
  /** The Task it stands for. */
  readonly id: string;
  /** What it says: the Task's name, led by an arrow toward it. */
  readonly text: string;
  readonly spoken: string;
}

const WIDTH = 264;
const LINE = 20;
const CHARACTER = 7.4;
const EDGES = 12;

/** A name takes as many lines as it needs, up to three. */
const heightOf = (text: string) =>
  EDGES + LINE * Math.min(3, Math.ceil((text.length * CHARACTER) / (WIDTH - 2 * EDGES)));
const GAP = 8;

const NOWHERE: Insets = { left: 0, right: 0, top: 0, bottom: 0 };

/** The part of the canvas no toolbar or panel covers. */
export function freeArea(
  size: Pick<ScreenRect, 'width' | 'height'>,
  insets: Insets = NOWHERE,
): ScreenRect {
  return {
    x: insets.left,
    y: insets.top,
    width: size.width - insets.left - insets.right,
    height: size.height - insets.top - insets.bottom,
  };
}

/** Whether none of a rectangle can be seen. */
export function outOfView(rect: ScreenRect, area: ScreenRect): boolean {
  return (
    rect.x + rect.width < area.x ||
    rect.x > area.x + area.width ||
    rect.y + rect.height < area.y ||
    rect.y > area.y + area.height
  );
}

/**
 * The names to show at the edge for a selected Task.
 *
 * @param view - What is on screen.
 * @param selectedId - The selected item. Only a Task has stubs.
 */
export function stubsFor(view: LabelView, selectedId: string | null): Stub[] {
  const selected = selectedId === null ? undefined : view.map.items.get(selectedId);
  if (selected?.level !== 'task') return [];
  const area = freeArea(view, view.insets);
  const blockers = new Set<string>(openBlockers(view.model, selected.id).map((task) => task.id));
  const linked = [
    ...(view.model.links.before.get(selected.id) ?? []),
    ...(view.model.links.after.get(selected.id) ?? []),
  ];
  const stubs = [...new Set<string>(linked)].flatMap((id): Stub[] => {
    const item = view.map.items.get(id);
    const task = view.model.tasks.get(id);
    if (item === undefined || task === undefined) return [];
    const rect = screenRect(view, item);
    if (!outOfView(rect, area)) return [];
    const text = `${arrowToward(rect, area)} ${task.title}`;
    const size = { width: WIDTH, height: heightOf(text) };
    const centerX = rect.x + rect.width / 2 - size.width / 2;
    const centerY = rect.y + rect.height / 2 - size.height / 2;
    const side = blockers.has(id) ? 'Blocked by' : 'Blocks';
    return [
      {
        id,
        text,
        spoken: `${side} ${task.title}. Go to it.`,
        x: clamp(centerX, area.x + GAP, area.x + area.width - size.width - GAP),
        y: clamp(centerY, area.y + GAP, area.y + area.height - size.height - GAP),
        ...size,
      },
    ];
  });
  const chosen = view.map.items.get(selected.id);
  return apart(stubs, area, chosen === undefined ? [] : [screenRect(view, chosen)]);
}

const clamp = (value: number, low: number, high: number) => Math.max(low, Math.min(value, high));

function arrowToward(rect: ScreenRect, area: ScreenRect): string {
  if (rect.y + rect.height < area.y) return '↑';
  if (rect.y > area.y + area.height) return '↓';
  return rect.x < area.x ? '←' : '→';
}

function screenRect(view: LabelView, item: MapItem): ScreenRect {
  const { x, y, zoom } = view.camera;
  const rect = view.place(item);
  return {
    x: rect.x * zoom + x,
    y: rect.y * zoom + y,
    width: rect.width * zoom,
    height: rect.height * zoom,
  };
}

const crosses = (a: ScreenRect, b: ScreenRect) =>
  a.x < b.x + b.width + GAP &&
  b.x < a.x + a.width + GAP &&
  a.y < b.y + b.height + GAP &&
  b.y < a.y + a.height + GAP;

/**
 * Move each name to the nearest height along its edge where it covers neither the selection nor
 * another name. One with no room is left out, and the panel still lists it.
 */
function apart(stubs: readonly Stub[], area: ScreenRect, kept: readonly ScreenRect[]): Stub[] {
  const taken: ScreenRect[] = [...kept];
  const placed: Stub[] = [];
  const fits = (stub: Stub) =>
    stub.y >= area.y &&
    stub.y + stub.height <= area.y + area.height &&
    taken.every((other) => !crosses(stub, other));
  for (const stub of [...stubs].sort((a, b) => a.y - b.y)) {
    const heights = taken.flatMap((other) => [
      other.y - stub.height - GAP,
      other.y + other.height + GAP,
    ]);
    const y = [stub.y, ...heights.sort((a, b) => Math.abs(a - stub.y) - Math.abs(b - stub.y))].find(
      (height) => fits({ ...stub, y: height }),
    );
    if (y === undefined) continue;
    placed.push({ ...stub, y });
    taken.push({ ...stub, y });
  }
  return placed;
}
