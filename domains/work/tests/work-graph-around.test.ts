/** What a selected item's lines join, and the boxes they keep out of. */
import { describe, expect, it } from 'vitest';

import { focusLinks } from '../src/work-graph-around';
import { layoutWorkGraph, type MapInput, type MapItem } from '../src/work-graph-map';

const view = { width: 1200, height: 800 };

/** Two teams. "build" and "design" share one, and "launch" waits for both from the other. */
const input: MapInput = {
  view,
  lanes: false,
  containers: [
    { id: 'design', groupId: 'studio' },
    { id: 'build', groupId: 'studio' },
    { id: 'launch', groupId: 'sales' },
    { id: 'party', groupId: null },
  ],
  tasks: [
    { id: 'sketch', containerId: 'design', parentId: null },
    { id: 'colors', containerId: 'design', parentId: 'sketch' },
    { id: 'code', containerId: 'build', parentId: null },
    { id: 'test', containerId: 'build', parentId: null },
    { id: 'announce', containerId: 'launch', parentId: null },
    { id: 'cake', containerId: 'party', parentId: null },
  ],
  taskLinks: [
    { from: 'sketch', to: 'code' },
    { from: 'code', to: 'test' },
    { from: 'sketch', to: 'announce' },
    { from: 'test', to: 'announce' },
  ],
  containerLinks: [{ from: 'design', to: 'build' }],
};
const map = layoutWorkGraph(input);
const keys = (id: string) => focusLinks(map, id)?.map((link) => link.key);

const placed = (id: string): MapItem => {
  const item = map.items.get(id);
  if (!item) throw new Error(`${id} was not placed`);
  return item;
};

describe('focusLinks', () => {
  it.each([
    ['a task', 'code', ['sketch>code', 'code>test']],
    ['a project', 'build', ['design>build', 'build>launch']],
    ['a team', 'sales', ['studio>sales']],
    ['something that nothing blocks', 'cake', []],
  ])('gives only the lines that touch %s', (_name, id, expected) => {
    expect(new Set(keys(id))).toEqual(new Set(expected));
  });

  it('includes a line that the whole graph leaves out as already said', () => {
    expect(map.links.find((link) => link.key === 'design>launch')?.implied).toBe(true);
    expect(keys('design')).toContain('design>launch');
  });

  it('runs every line of a selected task outside the other tasks it passes', () => {
    const others = ['colors', 'test', 'cake'].map(placed);
    for (const link of focusLinks(map, 'sketch') ?? []) {
      expect(link.square).toBe(true);
      for (const [index, to] of (link.route ?? []).slice(1).entries()) {
        const from = link.route?.[index] ?? to;
        const covers = others.filter(
          (box) =>
            Math.max(from.x, to.x) > box.x &&
            Math.min(from.x, to.x) < box.x + box.width &&
            Math.max(from.y, to.y) > box.y &&
            Math.min(from.y, to.y) < box.y + box.height,
        );
        expect(covers.map((box) => box.id)).toEqual([]);
      }
    }
  });

  it('keeps the answer for a layout, and has none for what is not on it', () => {
    expect(focusLinks(map, 'code')).toBe(focusLinks(map, 'code'));
    expect(focusLinks(map, 'elsewhere')).toBeNull();
  });
});

describe('headers and large teams', () => {
  const projects = (count: number, name: string): MapInput => ({
    ...input,
    containers: Array.from({ length: count }, (_, index) => ({
      id: `p${String(index)}`,
      groupId: 'studio',
      name,
    })),
    tasks: [],
    taskLinks: [],
    containerLinks: [],
  });

  it('makes every header taller when one name needs more lines', () => {
    const short = layoutWorkGraph(projects(40, 'Website'));
    const long = layoutWorkGraph(
      projects(
        40,
        'Move every customer to the new billing system before the old one is switched off',
      ),
    );
    expect(long.containerHeader).toBeGreaterThan(short.containerHeader);
  });

  it('lays one very large team out to scroll down, as wide as the view', () => {
    const team = layoutWorkGraph({
      ...projects(300, 'Website'),
      tasks: Array.from({ length: 31 }, (_, index) => ({
        id: `t${String(index)}`,
        containerId: 'p0',
        parentId: null,
      })),
    });
    expect(team.width * team.legibleZoom).toBeLessThanOrEqual(view.width);
    expect(team.height * team.legibleZoom).toBeGreaterThan(view.height);
  });
});
