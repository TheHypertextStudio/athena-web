import { headerPixels } from '@docket/work/work-graph-header';
import { describe, expect, it } from 'vitest';

import {
  cameraBetween,
  cameraForLevel,
  cameraInto,
  cameraPicking,
  cameraShowing,
  detailAt,
  homeCamera,
  itemAt,
  levelAt,
  levelsOf,
  wholeCamera,
  zoomAt,
} from '../src/camera';
import { lineCurve, onScreen, routedLine } from '../src/lines';
import { fitTitle, topPadding } from '../src/text';

import { largeMap, mapOf, modelOf, VIEW } from './fixture';

const first = <T>(items: Iterable<T>, matches: (item: T) => boolean): T => {
  for (const item of items) if (matches(item)) return item;
  throw new Error('Nothing matched');
};

describe('where the graph opens', () => {
  it('shows all of a small graph with its Tasks readable', () => {
    const map = mapOf(modelOf());
    const home = homeCamera(map, VIEW);

    expect(home.x).toBeGreaterThanOrEqual(VIEW.insets.left - 1);
    expect(map.height * home.zoom).toBeLessThanOrEqual(700 - 160 + 1);
    expect(levelsOf(map, VIEW)).toEqual(['tasks', 'details']);
  });

  it('starts a graph too large to fit at the top, with names wide enough to read', () => {
    const map = largeMap(300);
    const home = homeCamera(map, VIEW);
    const group = first(map.items.values(), (item) => item.level === 'group');

    expect(home.y).toBe(VIEW.insets.top);
    expect(group.width * home.zoom).toBeGreaterThan(120);
    // It scrolls down and not sideways.
    expect(map.width * home.zoom).toBeLessThanOrEqual(VIEW.width);
  });
});

describe('zoom levels', () => {
  const map = largeMap(6);

  it('goes from groups to Projects to Tasks to details', () => {
    expect(levelsOf(map, VIEW)).toEqual(['groups', 'containers', 'tasks', 'details']);
    expect([0.15, 0.34, 0.85, 1.6].map((zoom) => levelAt(map, zoom))).toEqual([
      'groups',
      'containers',
      'tasks',
      'details',
    ]);
  });

  it('draws Task blocks only once a Project has room for its name above them', () => {
    const words = headerPixels(map, 0.12) / map.containerHeader;
    expect(detailAt(map, words * 0.6).blocks).toBe(0);
    expect(detailAt(map, words).blocks).toBe(1);
    expect(detailAt(map, 0.34)).toMatchObject({ blocks: 1, tasks: 0 });
    expect(detailAt(map, 0.05)).toMatchObject({ containers: 0 });
  });

  it('goes to the level a person picks', () => {
    const camera = homeCamera(map, VIEW);
    const request = { map, camera, view: VIEW, selectedId: null };

    expect(cameraForLevel({ ...request, level: 'groups' })).toEqual(camera);
    expect(levelAt(map, cameraForLevel({ ...request, level: 'containers' }).zoom)).toBe(
      'containers',
    );
    expect(
      levelAt(map, cameraForLevel({ ...request, level: 'tasks', selectedId: 't3' }).zoom),
    ).toBe('tasks');
  });
});

describe('showing everything', () => {
  it('fits a graph that opens too large to see at once', () => {
    const map = largeMap(40);
    const whole = wholeCamera(map, VIEW);

    expect(whole.zoom).toBeLessThan(homeCamera(map, VIEW).zoom);
    expect(whole.y).toBeGreaterThanOrEqual(VIEW.insets.top - 1);
    expect(whole.y + map.height * whole.zoom).toBeLessThanOrEqual(
      VIEW.height - VIEW.insets.bottom + 1,
    );
  });
});

describe('zooming to Tasks with nothing chosen', () => {
  it('starts at the first Task of a Project', () => {
    const map = largeMap(6);
    const camera = cameraForLevel({
      map,
      level: 'tasks',
      camera: homeCamera(map, VIEW),
      view: VIEW,
      selectedId: null,
    });
    const starts = [...map.items.values()]
      .filter((item) => item.level === 'container')
      .map((item) => Math.round(item.y * camera.zoom + camera.y));

    expect(levelAt(map, camera.zoom)).toBe('tasks');
    expect(starts.some((top) => top >= VIEW.insets.top)).toBe(true);
  });
});

describe('picking something', () => {
  const map = largeMap(6);
  const home = homeCamera(map, VIEW);
  const of = (level: string) => first(map.items.values(), (item) => item.level === level);

  it('opens a box, and stays put when the box is open already', () => {
    const box = of('container');
    const opened = cameraPicking(map, box, home, VIEW);
    expect(opened).toEqual(cameraInto(box, VIEW));
    expect(levelAt(map, opened.zoom)).toBe('tasks');
    const again = cameraPicking(map, box, opened, VIEW);
    expect(again.zoom).toBe(opened.zoom);
    expect(again.y).toBeCloseTo(opened.y);
    const near = { ...opened, zoom: 2 };
    expect(cameraPicking(map, box, near, VIEW).zoom).toBe(2);
  });

  it('brings a Task closer only when it is too small to read', () => {
    const task = of('task');
    const readable = cameraPicking(map, task, home, VIEW);
    expect(levelAt(map, readable.zoom)).toBe('tasks');
    expect(cameraPicking(map, task, readable, VIEW)).toEqual(readable);
    const away = { ...readable, x: readable.x + 5000 };
    expect(cameraPicking(map, task, away, VIEW)).toMatchObject({ zoom: readable.zoom });
    expect(cameraPicking(map, task, away, VIEW).x).toBeLessThan(away.x);
  });
});

describe('moving the view', () => {
  const map = largeMap(6);
  const task = first(map.items.values(), (item) => item.level === 'task');

  it('keeps the point under the pointer still while zooming', () => {
    const before = { x: 10, y: 20, zoom: 0.5 };
    const after = zoomAt(before, { x: 300, y: 200 }, 1.5);

    expect((300 - after.x) / after.zoom).toBeCloseTo((300 - before.x) / before.zoom);
    expect((200 - after.y) / after.zoom).toBeCloseTo((200 - before.y) / before.zoom);
  });

  it('finds the Task under a point, and the Project behind it when Tasks cannot be read', () => {
    const near = cameraInto(task, VIEW);
    const at = {
      x: (task.x + task.width / 2) * near.zoom + near.x,
      y: (task.y + task.height / 2) * near.zoom + near.y,
    };
    expect(itemAt(map, near, at)?.id).toBe(task.id);

    const far = { x: 0, y: 0, zoom: 0.3 };
    const point = { x: (task.x + 5) * 0.3, y: (task.y + 5) * 0.3 };
    expect(itemAt(map, far, point)?.id).toBe(task.containerId);
    expect(itemAt(map, far, { x: -500, y: -500 })).toBeNull();
  });

  it('moves no further than it must to show an item', () => {
    const inside = cameraInto(task, VIEW);
    expect(cameraShowing(task, inside, VIEW)).toEqual(inside);

    const moved = cameraShowing(task, { ...inside, x: inside.x + 2000 }, VIEW);
    expect(task.x * moved.zoom + moved.x + task.width * moved.zoom).toBeCloseTo(1000 - 24);
  });

  it('ends exactly where it was going', () => {
    const from = { x: 0, y: 0, zoom: 0.2 };
    const to = { x: -300, y: -100, zoom: 1 };

    expect(cameraBetween(from, to, 1, VIEW)).toEqual(to);
    expect(cameraBetween(from, to, 0, VIEW).x).toBeCloseTo(0);
    const half = cameraBetween(from, to, 0.5, VIEW).zoom;
    expect(half).toBeGreaterThan(0.2);
    expect(half).toBeLessThan(1);
  });
});

describe('going to what is chosen', () => {
  const map = largeMap(6);
  const home = homeCamera(map, VIEW);
  const of = (level: string) => first(map.items.values(), (item) => item.level === level);
  const middleOf = (item: ReturnType<typeof of>, camera: typeof home) => ({
    x: (item.x + item.width / 2) * camera.zoom + camera.x,
    y: (item.y + item.height / 2) * camera.zoom + camera.y,
  });

  it('puts the chosen Project in the same place as a chosen Task would be', () => {
    const request = { map, camera: home, view: VIEW };
    const [project, task] = [of('container'), of('task')];
    const toProject = cameraForLevel({ ...request, level: 'containers', selectedId: project.id });
    const toTask = cameraForLevel({ ...request, level: 'details', selectedId: task.id });

    expect(middleOf(project, toProject).x).toBeCloseTo(middleOf(task, toTask).x);
    expect(middleOf(project, toProject).y).toBeCloseTo(middleOf(task, toTask).y);
  });

  it('opens a team less closely than a Project', () => {
    const team = cameraInto(of('group'), VIEW);

    expect(levelAt(map, team.zoom)).toBe('containers');
    expect(team.zoom).toBeLessThan(cameraInto(of('container'), VIEW).zoom);
  });

  it('shows the start of an item that is above and to the left of the view', () => {
    const task = of('task');
    const inside = cameraInto(task, VIEW);
    const moved = cameraShowing(task, { ...inside, x: inside.x - 3000, y: inside.y - 3000 }, VIEW);

    expect(task.x * moved.zoom + moved.x).toBeCloseTo(VIEW.insets.left);
    expect(task.y * moved.zoom + moved.y).toBeCloseTo(VIEW.insets.top);
  });
});

describe('a graph with no work', () => {
  it('opens at its real size, with nothing to go to', () => {
    const map = largeMap(0);
    const home = homeCamera(map, VIEW);

    expect(home).toEqual({ x: 0, y: 0, zoom: 1 });
    expect(wholeCamera(map, VIEW)).toEqual(home);
    for (const level of ['containers', 'tasks', 'details'] as const) {
      expect(cameraForLevel({ map, level, camera: home, view: VIEW, selectedId: null })).toEqual(
        home,
      );
    }
  });
});

describe('dependency lines', () => {
  const box = (x: number, y: number) => ({ x, y, width: 100, height: 40 });
  const line = (from: ReturnType<typeof box>, to: ReturnType<typeof box>) =>
    lineCurve({ from, to, level: 'task', zoom: 1, offset: 0 });

  it('leaves and arrives on the sides that face each other', () => {
    expect(line(box(0, 0), box(200, 0))).toMatchObject({ start: { x: 100 }, end: { x: 200 } });
    expect(line(box(200, 0), box(0, 0))).toMatchObject({ start: { x: 200 }, end: { x: 100 } });
    expect(line(box(0, 0), box(0, 60))).toMatchObject({ start: { y: 40 }, end: { y: 60 } });
    expect(line(box(0, 60), box(0, 0))).toMatchObject({ start: { y: 60 }, end: { y: 40 } });
  });

  it('does not fold back on itself in a narrow gap', () => {
    const { start, bendStart, bendEnd, end } = line(box(0, 0), box(110, 60));

    expect(bendStart.x - start.x).toBeCloseTo(7);
    expect(end.x - bendEnd.x).toBeCloseTo(7);
  });

  it('goes around whatever sits between two boxes in one column', () => {
    const { start, bendStart, end } = line(box(0, 0), box(0, 300));

    expect(start.x).toBe(100);
    expect(end.x).toBe(100);
    expect(bendStart.x).toBeGreaterThan(100);
  });

  it('pins a routed line to its boxes', () => {
    const middle = { x: 150, y: 90 };
    const route = [{ x: 1, y: 1 }, middle, { x: 2, y: 2 }];

    expect(routedLine(route, box(0, 0), box(200, 0))).toEqual([
      { x: 100, y: 20 },
      middle,
      { x: 200, y: 20 },
    ]);
  });

  it('is skipped when nothing of it can be seen', () => {
    expect(onScreen([box(-500, 0)], VIEW)).toBe(false);
    // A line between two boxes off opposite edges still crosses the screen.
    expect(onScreen([box(-500, 0), box(2000, 0)], VIEW)).toBe(true);
  });
});

describe('fitting text', () => {
  it('gives a long title more lines, but never more than the card holds', () => {
    const long = 'Prepare the distribution licensing and purchase support for launch';

    expect(fitTitle('Short', { width: 200, height: 68 })).toEqual({ titleLines: 1, spareLines: 2 });
    expect(fitTitle(long, { width: 150, height: 48 }).titleLines).toBe(2);
    expect(fitTitle(long, { width: 150, height: 20 })).toEqual({ titleLines: 1, spareLines: 0 });
    expect(topPadding(48, 2)).toBe(4);
    expect(topPadding(10, 2)).toBe(0);
  });
});
