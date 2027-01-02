import { describe, expect, it } from 'vitest';

import { arrangeBoxes, dependencyOrder, LinkIndex } from '../src/work-graph-arrange';
import { layoutWorkGraph, type MapInput, type MapItem, TASK_BOX } from '../src/work-graph-map';

const view = { width: 1200, height: 800 };
const empty: MapInput = {
  tasks: [],
  containers: [],
  taskLinks: [],
  containerLinks: [],
  lanes: false,
  view,
};

const task = (id: string, containerId: string, parentId: string | null = null) => ({
  id,
  containerId,
  parentId,
});

/** Three teams of projects with dependencies inside and between them. */
function company(projects: number, tasksEach: number): MapInput {
  const containers = Array.from({ length: projects }, (_, index) => ({
    id: `p${String(index)}`,
    groupId: `g${String(index % 3)}`,
  }));
  const tasks = containers.flatMap(({ id }) =>
    Array.from({ length: tasksEach }, (_, index) => task(`${id}t${String(index)}`, id)),
  );
  const taskLinks = containers.flatMap(({ id }, index) => [
    { from: `${id}t0`, to: `${id}t1` },
    ...(index > 0 ? [{ from: `p${String(index - 1)}t0`, to: `${id}t2` }] : []),
  ]);
  return { ...empty, containers, tasks, taskLinks };
}

const get = (items: ReadonlyMap<string, MapItem>, id: string): MapItem => {
  const item = items.get(id);
  if (!item) throw new Error(`${id} was not placed`);
  return item;
};

const inside = (inner: MapItem, outer: MapItem) =>
  inner.x >= outer.x &&
  inner.y >= outer.y &&
  inner.x + inner.width <= outer.x + outer.width + 0.01 &&
  inner.y + inner.height <= outer.y + outer.height + 0.01;

const overlap = (a: MapItem, b: MapItem) =>
  a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;

/** Every item sits in what holds it, and nothing at one level covers a neighbour. */
function expectTidy(items: ReadonlyMap<string, MapItem>) {
  const all = [...items.values()];
  for (const item of all) {
    if (item.level === 'container' && item.parentId !== null) {
      expect(inside(item, get(items, item.parentId))).toBe(true);
    }
    if (item.level === 'task' && item.containerId !== null) {
      expect(inside(item, get(items, item.containerId))).toBe(true);
    }
  }
  for (const level of ['group', 'container', 'task']) {
    const peers = all.filter((item) => item.level === level);
    peers.forEach((item, index) => {
      expect(peers.slice(index + 1).filter((other) => overlap(item, other))).toEqual([]);
    });
  }
}

describe('layoutWorkGraph', () => {
  it('returns an empty map for no work', () => {
    expect(layoutWorkGraph(empty)).toMatchObject({ width: 0, height: 0, hasGroups: false });
  });

  it.each([
    ['a small graph', company(3, 3), true],
    ['a large graph', company(9, 6), false],
    ['lanes', { ...company(9, 6), lanes: true }, false],
  ])('keeps %s inside its containers with nothing overlapping', (_name, input, compact) => {
    const map = layoutWorkGraph(input);
    expect(map.items.size).toBe(input.tasks.length + input.containers.length + 3);
    expect(map.compact).toBe(compact);
    expectTidy(map.items);
  });

  it('gives lanes one shared width, one under another', () => {
    const map = layoutWorkGraph({ ...company(9, 6), lanes: true });
    const lanes = [...map.items.values()].filter((item) => item.level === 'group');
    expect(new Set(lanes.map((lane) => lane.width)).size).toBe(1);
    expect(new Set(lanes.map((lane) => lane.x))).toEqual(new Set([0]));
  });

  it('gives projects one width, and a height that follows their tasks', () => {
    const sized = (id: string, count: number) =>
      Array.from({ length: count }, (_, index) => task(`${id}-${String(index)}`, id));
    const map = layoutWorkGraph({
      ...empty,
      containers: ['small', 'medium', 'huge'].map((id) => ({ id, groupId: `team-${id}` })),
      tasks: [...sized('small', 5), ...sized('medium', 8), ...sized('huge', 400)],
    });
    const [small, medium, huge] = ['small', 'medium', 'huge'].map((id) => get(map.items, id));

    expect(new Set([small, medium, huge].map((box) => box?.width)).size).toBe(1);
    expect(huge?.height).toBeGreaterThan(small?.height ?? Infinity);
    expectTidy(map.items);
  });

  it.each([1, 2, 3, 4, 6, 9])('fills the whole width of a project with %i tasks', (count) => {
    // Enough other work that tasks are spread out and not stacked.
    const input = company(3, 4);
    const map = layoutWorkGraph({
      ...input,
      containers: [...input.containers, { id: 'filled', groupId: 'alone' }],
      tasks: [
        ...input.tasks,
        ...Array.from({ length: 31 }, (_, index) => task(`other-${String(index)}`, 'other')),
        ...Array.from({ length: count }, (_, index) => task(`f${String(index)}`, 'filled')),
      ],
    });
    const box = get(map.items, 'filled');
    const inside = [...map.items.values()].filter(
      (item) => item.level === 'task' && item.containerId === 'filled',
    );
    const left = Math.min(...inside.map((item) => item.x)) - box.x;
    const right = box.x + box.width - Math.max(...inside.map((item) => item.x + item.width));
    const bottom = box.y + box.height - Math.max(...inside.map((item) => item.y + item.height));
    expect(left).toBeCloseTo(right);
    expect(left).toBe(map.containerInset);
    expect(bottom).toBeLessThanOrEqual(map.containerInset);
  });

  it('puts what comes first to the left when tasks are spread out', () => {
    const map = layoutWorkGraph(company(9, 6));
    const first = get(map.items, 'p0t0');
    expect(first.x + first.width).toBeLessThan(get(map.items, 'p0t1').x);
  });

  it('indents subtasks under their parent, even when they are filed in another container', () => {
    const map = layoutWorkGraph({
      ...empty,
      containers: [
        { id: 'party', groupId: null },
        { id: 'home', groupId: null },
      ],
      tasks: [
        task('invite', 'party'),
        task('design', 'home', 'invite'),
        task('print', 'party', 'design'),
      ],
    });
    const [invite, design, print] = ['invite', 'design', 'print'].map((id) => get(map.items, id));
    expect(design).toMatchObject({ containerId: 'party', parentId: 'invite', depth: 1 });
    expect(print?.depth).toBe(2);
    expect(design?.x).toBe((invite?.x ?? 0) + TASK_BOX.indent);
    expect(print?.y).toBeGreaterThan(design?.y ?? Infinity);
  });

  it('places tasks whose parents form a loop instead of hanging', () => {
    const map = layoutWorkGraph({
      ...empty,
      containers: [{ id: 'party', groupId: null }],
      tasks: [task('a', 'party', 'b'), task('b', 'party', 'a'), task('c', 'party')],
    });
    expect(map.items.has('c')).toBe(true);
  });

  it('counts the dependencies a line between containers or groups stands for', () => {
    const map = layoutWorkGraph({
      ...empty,
      containers: [
        { id: 'p1', groupId: 'g1' },
        { id: 'p2', groupId: 'g2' },
      ],
      tasks: [task('a', 'p1'), task('b', 'p1'), task('c', 'p2')],
      taskLinks: [
        { from: 'a', to: 'c' },
        { from: 'b', to: 'c' },
      ],
      containerLinks: [{ from: 'p1', to: 'p2' }],
    });
    const count = (key: string) => map.links.find((link) => link.key === key)?.count;
    expect(count('p1>p2')).toBe(3);
    expect(count('g1>g2')).toBe(3);
    expect(count('a>c')).toBe(1);
  });

  it('draws the same picture for the same work', () => {
    expect(layoutWorkGraph(company(6, 6))).toEqual(layoutWorkGraph(company(6, 6)));
  });
});

describe('arrangeBoxes', () => {
  const boxes = ['a', 'b', 'c', 'd'].map((id) => ({ id, width: 100, height: 40 }));
  const chain = [
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'd' },
  ];

  it('wraps a chain that is too wide, still in order', () => {
    const wrapped = arrangeBoxes(boxes, chain, { gapX: 20, gapY: 10, maxAspect: 3 });
    expect(wrapped.width).toBeLessThan(400);
    expect(wrapped.routes.size).toBe(0);
    const order = [...wrapped.at].sort(([, p], [, q]) => p.y - q.y || p.x - q.x).map(([id]) => id);
    expect(order).toEqual(['a', 'b', 'c', 'd']);
  });

  it('says how tall the row of each wrapped box is', () => {
    const mixed = [30, 50, 20].map((height, index) => ({
      id: `b${String(index)}`,
      width: 100,
      height,
    }));
    const { rowHeights } = arrangeBoxes(mixed, [], { gapX: 10, gapY: 10, wrapWidth: 210 });

    expect([...rowHeights]).toEqual([
      ['b0', 50],
      ['b1', 50],
      ['b2', 20],
    ]);
  });

  it('puts boxes with no line underneath the ones that have one', () => {
    const placed = arrangeBoxes(boxes, chain.slice(0, 1), { gapX: 20, gapY: 10 });
    expect(placed.at.get('c')?.y).toBeGreaterThan(placed.at.get('a')?.y ?? Infinity);
  });
});

describe('dependencyOrder', () => {
  it('puts what blocks first, and otherwise keeps the order given', () => {
    const links = [{ from: 'c', to: 'a' }];

    expect(dependencyOrder(['a', 'b', 'c', 'd'], links)).toEqual(['b', 'c', 'a', 'd']);
  });

  it('starts a loop with whatever is held back least', () => {
    const links = [
      { from: 'a', to: 'b', count: 5 },
      { from: 'b', to: 'a', count: 1 },
    ];

    expect(dependencyOrder(['b', 'a'], links)).toEqual(['a', 'b']);
  });

  it('finishes a loop before the work that the loop holds back', () => {
    // "late" is held back once and each member of the loop twice, but it cannot start before them.
    const links = [
      { from: 'a', to: 'b', count: 2 },
      { from: 'b', to: 'a', count: 2 },
      { from: 'b', to: 'late' },
    ];

    expect(dependencyOrder(['late', 'a', 'b'], links)).toEqual(['a', 'b', 'late']);
  });

  it('ignores lines to anything that is not listed', () => {
    expect(dependencyOrder(['a'], [{ from: 'x', to: 'a' }])).toEqual(['a']);
  });
});

describe('LinkIndex', () => {
  it('finds only the lines with both ends among the ids', () => {
    const inner = { from: 'a', to: 'b' };
    const index = new LinkIndex([inner, { from: 'a', to: 'z' }, { from: 'z', to: 'b' }]);

    expect(index.among(['a', 'b'])).toEqual([inner]);
  });
});

describe('a company too large for one screen', () => {
  it('is laid out to scroll down, with names that can be read', () => {
    const containers = Array.from({ length: 900 }, (_, index) => ({
      id: `p${String(index)}`,
      groupId: `g${String(index % 300)}`,
    }));
    const map = layoutWorkGraph({ ...empty, containers });

    expect(map.width * map.legibleZoom).toBeLessThanOrEqual(view.width);
    expect(map.height * map.legibleZoom).toBeGreaterThan(view.height);
    expectTidy(map.items);
  });

  it('keeps dependency order when there are too many lines to rank', () => {
    const boxes = Array.from({ length: 200 }, (_, index) => ({
      id: `b${String(index)}`,
      width: 100,
      height: 50,
    }));
    // Every box waits for the one listed after it.
    const links = boxes.slice(1).map((box, index) => ({ from: box.id, to: `b${String(index)}` }));
    const { at, routes } = arrangeBoxes(boxes, links, { gapX: 10, gapY: 10 });

    expect(at.get('b199')).toEqual({ x: 0, y: 0 });
    expect(at.get('b0')?.y).toBeGreaterThan(0);
    expect(routes.size).toBe(0);
  });
});
