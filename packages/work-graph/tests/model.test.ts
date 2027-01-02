import { describe, expect, it } from 'vitest';

import {
  blockersWithoutLine,
  type ColumnRow,
  columnLevels,
  columnSections,
  placeSection,
  sideLinks,
} from '../src/column';
import { highlightFor } from '../src/highlight';
import { linkedChain, projectBoxId } from '../src/model';

import { field, id, mapOf, modelOf } from './fixture';

const app = projectBoxId(id('P', 1));
const site = projectBoxId(id('P', 2));
const filter = (key: string, value: string) => ({ field: key, op: 'eq', value }) as const;

describe('building a view of the work', () => {
  it('puts each Task in its Project, and counts what is finished', () => {
    const { map, boxes } = modelOf();

    expect(map.containers.map((container) => container.id).sort()).toEqual([app, site].sort());
    expect(boxes.get(app)).toMatchObject({ title: 'App', total: 4, completed: 1 });
  });

  it('puts Projects inside the Initiative they belong to', () => {
    const { map, boxes } = modelOf({ groupBy: field('initiative') });
    const groups = new Set(map.containers.map((container) => container.groupId));

    expect(groups.size).toBe(1);
    expect(boxes.get([...groups][0] ?? '')?.title).toBe('Launch');
  });

  it('mixes Tasks from every Project when it divides by a Task field', () => {
    const { map, boxes } = modelOf({ groupBy: field('status') });
    const titles = map.containers.map((container) => boxes.get(container.id)?.title);

    expect(map.containers.every((container) => container.groupId === null)).toBe(true);
    expect(titles).toHaveLength(2);
    // A subtask is drawn under its parent, wherever the parent is.
    const boxOf = new Map(map.tasks.map((task) => [task.id, task.containerId]));
    expect(boxOf.get(id('T', 3))).toBe(boxOf.get(id('T', 2)));
  });

  it('keeps blockers that a filter would hide, and marks them', () => {
    const { tasks, outside } = modelOf({ filters: [filter('project', id('P', 2))] });

    expect(tasks.has(id('T', 2))).toBe(true);
    expect(outside.has(id('T', 2))).toBe(true);
    expect(outside.has(id('T', 4))).toBe(false);
  });

  it('shows only what a chosen Task depends on or holds back', () => {
    const { tasks, outside } = modelOf({ focusTaskId: id('T', 1) });
    const shown = [...tasks.keys()].filter((taskId) => !outside.has(taskId));

    expect(shown).toContain(id('T', 2));
    expect(shown).toContain(id('T', 4));
    expect(shown).not.toContain(id('T', 5));
  });

  it('finds Tasks by the words in their titles', () => {
    const { tasks, outside } = modelOf({ search: 'headline' });

    expect([...tasks.keys()].filter((taskId) => !outside.has(taskId))).toEqual([id('T', 5)]);
  });

  it('follows a loop of dependencies once', () => {
    const loop = new Map([
      ['a', ['b']],
      ['b', ['a']],
    ]);

    expect([...linkedChain('a', loop)]).toEqual(['b']);
  });
});

describe('what stays bright', () => {
  it('is what the chosen Task directly waits on and holds back, with the boxes that hold it', () => {
    const model = modelOf();
    const bright = highlightFor(model, mapOf(model), id('T', 1));

    expect(bright?.items).not.toContain(id('T', 4));
    expect(bright?.items).toContain(app);
    expect(bright?.items).not.toContain(id('T', 5));
    expect(highlightFor(model, mapOf(model), null)).toBeNull();
  });

  it('is the neighbours of a chosen Project', () => {
    const model = modelOf();

    expect(highlightFor(model, mapOf(model), app)?.items).toContain(site);
  });
});

describe('the column on a phone', () => {
  it('has a level for groups only when there are groups', () => {
    expect(columnLevels(modelOf())).toEqual(['containers', 'tasks']);
    expect(columnLevels(modelOf({ groupBy: field('initiative') }))[0]).toBe('groups');
  });

  it('lists a Task after what blocks it and before its own subtasks', () => {
    const sections = columnSections(modelOf(), 'tasks');

    expect(sections.map((section) => section.boxId)).toEqual([app, site]);
    expect(sections[0]?.rows).toEqual([
      { id: id('T', 1), depth: 0 },
      { id: id('T', 2), depth: 0 },
      { id: id('T', 3), depth: 1 },
    ]);
    expect(sections[1]?.rows.map((row) => row.id)).toEqual([id('T', 5), id('T', 4)]);
  });

  it('shows Initiatives, then the Projects inside them', () => {
    const model = modelOf({ groupBy: field('initiative') });
    const [groups] = columnSections(model, 'groups');
    const [projects] = columnSections(model, 'containers');

    expect(groups?.rows).toHaveLength(1);
    expect(projects?.boxId).toBe(groups?.rows[0]?.id);
    expect(projects?.rows.map((row) => row.id)).toEqual([app, site]);
  });

  it('runs lines that overlap in separate tracks, the short one nearest the rows', () => {
    const rows: ColumnRow[] = ['a', 'b', 'c'].map((row) => ({ id: row, depth: 0 }));
    const links = [
      { from: 'a', to: 'c' },
      { from: 'a', to: 'b' },
    ];
    const { lines, tracks, height } = placeSection({ boxId: null, rows, links }, () => 50);

    expect(height).toBe(150);
    expect(tracks).toBe(2);
    expect(lines.find((line) => line.to === 'b')?.track).toBe(0);
    expect(lines.find((line) => line.to === 'c')?.track).toBe(1);
  });

  it('names a blocker in another Project, which has no line to it', () => {
    const model = modelOf();
    const site = columnSections(model, 'tasks')[1];
    if (site === undefined) throw new Error('There is no second Project');

    expect(blockersWithoutLine(model, id('T', 4), site)).toEqual(['Publish the app']);
  });

  it('names a blocking Project when there is no room left for its line', () => {
    const rows: ColumnRow[] = Array.from({ length: 8 }, (_, index) => ({
      id: `p${String(index)}`,
      depth: 0,
    }));
    // Every line ends at the last row, so no two can share a track.
    const links = rows.slice(0, -1).map((row) => ({ from: row.id, to: 'p7' }));
    const section = { boxId: null, rows, links };
    const plain = modelOf();
    const [box] = plain.boxes.values();
    if (box === undefined) throw new Error('There is no box');
    const boxes = new Map(rows.map((row) => [row.id, { ...box, id: row.id, title: row.id }]));

    expect(sideLinks(section)).toHaveLength(5);
    expect(blockersWithoutLine({ ...plain, boxes }, 'p7', section)).toEqual(['p0', 'p1']);
  });
});
