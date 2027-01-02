import { WorkGraphOut } from '@docket/work/work-graph-contract';
import { labelForValue, optionsFor } from '@docket/work/view-fields';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { cameraForLevel, homeCamera, levelsOf } from '../src/camera';
import type { WorkGraphCardData } from '../src/card-data';
import { createWorkGraphCard } from '../src/card/index';
import { filterHas, filterText, requestFor, scopeOf, toggleFilter } from '../src/card/state';
import { defaultGroupKey, UNSET, workGraphCatalog, type WorkGraphRow } from '../src/catalog';
import { layoutSection, sidePath } from '../src/column-rows';
import { columnSections } from '../src/column';
import { factBook } from '../src/facts';
import { levelLabels } from '../src/labels';
import { boxNeighbours, buildWorkGraphModel, projectBoxId } from '../src/model';
import { fitTitle, measureTitlesIn, titleWidth, topPadding } from '../src/text';

import { cardData, cardPage, fakeBrowser, resultWith } from './card-host';
import { COMPANY, COMPANY_NAMES } from './company';
import { id, largeMap, mapOf, ORG, VIEW } from './fixture';

const catalogOf = (singleProject = false) =>
  workGraphCatalog(COMPANY, COMPANY_NAMES, singleProject);
const field = (key: string, singleProject = false) => {
  const found = catalogOf(singleProject).find((item) => item.key === key);
  if (found === undefined) throw new Error(`No field called ${key}`);
  return found;
};
const modelBy = (key: string | null, focusTaskId: string | null = null) =>
  buildWorkGraphModel({
    orgId: ORG,
    graph: COMPANY,
    catalog: catalogOf(true),
    scope: undefined,
    view: { filters: [], search: '', groupBy: key === null ? null : field(key, true), focusTaskId },
  });
const titles = (key: string) => {
  const model = modelBy(key);
  return [...model.boxes.values()].map((box) => box.title);
};

describe('the fields of a graph', () => {
  it.each([
    ['initiative', ['Launch', 'No initiative']],
    ['program', ['Events', 'No program']],
    ['team', ['Product']],
    ['lead', ['Dana Reyes', 'No lead']],
    ['health', ['At risk', 'No health']],
    ['assignee', ['Dana Reyes', 'Sam Okafor', 'Unassigned']],
    ['milestone', ['Before', 'The day', 'No milestone']],
    ['taskType', ['Task']],
    ['priority', ['Urgent']],
    ['projectType', ['Project']],
  ])('divides the work by %s', (key, expected) => {
    expect(titles(key)).toEqual(expect.arrayContaining(expected));
  });

  it('reads nothing from a Project that has no Tasks, and from a Task with no Project', () => {
    const [firstTask] = COMPANY.tasks;
    const [firstProject] = COMPANY.projects;
    if (firstTask === undefined || firstProject === undefined) throw new Error('No work');
    const bare: WorkGraphRow = { task: null, project: { ...firstProject, programId: null } };
    const loose: WorkGraphRow = { task: { ...firstTask, programId: null }, project: null };
    const read = (row: WorkGraphRow) =>
      Object.fromEntries(catalogOf(true).map((item) => [item.key, item.accessor(row)]));
    expect(read(bare)).toMatchObject({
      status: null,
      blocked: null,
      priority: null,
      taskType: null,
      assignee: null,
      program: UNSET,
      team: id('M', 1),
    });
    expect(read(loose)).toMatchObject({ project: UNSET, initiative: UNSET, blocked: 'no' });
    expect(field('initiative').values?.(loose)).toEqual([UNSET]);
  });

  it('puts fields in order, with anything unknown last', () => {
    const { rank } = field('health');
    expect(rank?.('off_track')).toBeLessThan(rank?.('on_track') ?? 0);
    expect(rank?.('something else')).toBeGreaterThan(rank?.('on_track') ?? 0);
  });

  it('offers milestones only inside one Project, where dividing by Project says nothing', () => {
    expect(catalogOf().some((item) => item.key === 'milestone')).toBe(false);
    expect(field('team', true).groupable).toBe(false);
    expect(optionsFor(field('milestone', true)).map((option) => option.label)).toEqual([
      'No milestone',
      'Before',
      'The day',
    ]);
    expect(labelForValue(field('team'), id('M', 1))).toBe('Product');
  });

  it('starts divided by what fits the graph', () => {
    expect(defaultGroupKey(COMPANY, undefined)).toBe('initiative');
    expect(defaultGroupKey(COMPANY, 'project')).toBe('milestone');
    expect(defaultGroupKey({ ...COMPANY, milestones: [] }, 'project')).toBeNull();
    expect(defaultGroupKey(COMPANY, 'program')).toBeNull();
  });

  it('names the zoom levels after the grouping', () => {
    expect(levelLabels(field('priority')).containers).toBe('Priorities');
    expect(levelLabels(field('status')).containers).toBe('Statuses');
    expect(levelLabels(field('team'))).toMatchObject({ groups: 'Teams', containers: 'Projects' });
    expect(levelLabels(null).groups).toBe('');
  });
});

describe('what is next to a Project', () => {
  it('joins saved Project links with links between Tasks', () => {
    const model = modelBy(null);
    const food = model.boxes.get(projectBoxId(id('P', 2)));
    if (food === undefined) throw new Error('Food has no box');
    const names = (side: 'before' | 'after') =>
      boxNeighbours(model, food, side).map((box) => box.title);
    expect(names('before')).toEqual(['Hall']);
    expect(names('after').sort()).toEqual(['Hall', 'Music']);
  });

  it('keeps only the chain of a Task in focus', () => {
    const model = modelBy(null, id('T', 4));
    expect([...model.tasks.keys()].sort()).toEqual([1, 2, 4, 7].map((index) => id('T', index)));
  });
});

describe('the list', () => {
  it('writes who does a Task, how far a Project is, and what blocks what', () => {
    const model = modelBy(null);
    const book = factBook({ graph: COMPANY, names: COMPANY_NAMES, waiting: new Map() });
    const lines = (level: 'containers' | 'tasks') =>
      columnSections(model, level).flatMap((section) => {
        const { texts, placed } = layoutSection({ model, section, book, width: 360 });
        for (const line of placed.lines) expect(sidePath(line, 40)).toMatch(/^M 40 /);
        return [...texts.values()].flatMap((text) => text.spoken);
      });
    expect(lines('tasks')).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Todo.*Dana Reyes/),
        expect.stringMatching(/\. Canceled/),
      ]),
    );
    expect(lines('containers')).toContainEqual(expect.stringContaining('1 of 4 done'));
  });
});

describe('the camera', () => {
  it('fits the width of a graph that is nearly readable, and starts at the top', () => {
    const map = largeMap(8);
    const width = (map.width * map.legibleZoom) / 1.1 + 48;
    const home = homeCamera(map, { ...VIEW, width, height: 260 });
    expect(home.zoom).toBeLessThan(map.legibleZoom);
    expect(home.zoom * map.width).toBeLessThanOrEqual(width);
    expect(home.y).toBe(VIEW.insets.top);
    const narrow = homeCamera(map, { ...VIEW, width: width / 4, height: 260 });
    expect(narrow.zoom).toBe(map.legibleZoom);
  });

  it('goes to every level, around the selection when there is one', () => {
    const map = mapOf(modelBy('initiative'));
    const camera = homeCamera(map, VIEW);
    const zooms = levelsOf(map, VIEW).map(
      (level) => cameraForLevel({ map, level, camera, view: VIEW, selectedId: null }).zoom,
    );
    expect(zooms).toEqual([...zooms].sort((left, right) => left - right));
    const near = (selectedId: string) =>
      cameraForLevel({ map, level: 'details', camera, view: VIEW, selectedId });
    expect(near(id('T', 2))).not.toEqual(near(id('T', 6)));
    expect(near('nothing')).toMatchObject({ zoom: near(id('T', 2)).zoom });
  });
});

describe('text', () => {
  it('keeps a title that just fits on one line', () => {
    const title = 'Hang the lights';
    expect(fitTitle(title, { width: titleWidth(title), height: 60 }).titleLines).toBe(1);
    expect(fitTitle(title, { width: titleWidth(title) - 1, height: 60 }).titleLines).toBe(2);
    expect(topPadding(10, 3)).toBe(0);
  });

  it('measures again for another typeface', () => {
    measureTitlesIn('serif');
    const before = titleWidth('Hang');
    measureTitlesIn('serif');
    expect(titleWidth('Hang')).toBe(before);
  });
});

describe('a view as a request', () => {
  const data = cardData({ graph: COMPANY, names: COMPANY_NAMES });

  it('turns filter values on and off', () => {
    const one = toggleFilter([], 'team', 'a');
    const two = toggleFilter(one, 'team', 'b');
    expect(filterHas(two, 'team', 'b')).toBe(true);
    expect(filterHas(two, 'lead', 'b')).toBe(false);
    const other = [...two, { field: 'lead', op: 'eq' as const, value: 'x' }];
    expect(toggleFilter(toggleFilter(other, 'team', 'a'), 'team', 'b')).toEqual([other[1]]);
  });

  it('says a filter in words, and sends it back the way the tool takes it', () => {
    const term = { field: 'lead', op: 'nin' as const, value: [UNSET, id('A', 1)] };
    expect(filterText(field('lead'), term)).toBe('Lead: not No lead, Dana Reyes');
    const view = { groupBy: null, filters: [term], search: 'cake' };
    expect(requestFor(data, view)).toMatchObject({
      groupBy: 'none',
      search: 'cake',
      filters: [{ field: 'lead', values: ['none', id('A', 1)], not: true }],
    });
    expect(requestFor(data, view, { scope: null })).not.toHaveProperty('scope');
  });

  it('has no scope for a Task or a whole workspace', () => {
    expect(scopeOf(cardData({ about: null }))).toBeUndefined();
    expect(scopeOf(cardData({ about: { kind: 'task', id: 'x', title: 'X' } }))).toBeUndefined();
  });
});

describe('a card with every kind of work', () => {
  let pen: ReturnType<typeof fakeBrowser>;
  beforeEach(() => {
    pen = fakeBrowser();
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function open(facts: Partial<WorkGraphCardData> = {}, width = 1200) {
    const page = cardPage({ width, fullscreen: true });
    const card = createWorkGraphCard(page.host);
    card.show(resultWith(cardData({ graph: COMPANY, names: COMPANY_NAMES, ...facts })));
    vi.advanceTimersByTime(600);
    return { ...page, pen };
  }

  it.each(['initiative', 'program', 'team', 'status', 'assignee', 'health'])(
    'draws every level when divided by %s',
    (groupBy) => {
      const page = open({ groupBy });
      for (const name of page.texts('[aria-label="Zoom to"] button')) {
        page.press(name);
        vi.advanceTimersByTime(600);
        expect(page.all('.wg-label').length).toBeGreaterThan(0);
        page.press('Show everything');
        vi.advanceTimersByTime(600);
      }
    },
  );

  it.each([1, 2, 3, 4, 5, 6, 7])('opens on Task %i with its details', (index) => {
    const page = open({ selectedId: id('T', index), level: 'details' });
    const task = COMPANY.tasks.find((item) => item.id === id('T', index));
    expect(page.texts('.wg-details-title')).toEqual([task?.title]);
    expect(page.texts('.wg-facts span')[0]).toContain(task?.statusName);
  });

  it.each([1, 2, 3])('opens on Project %i with its details', (index) => {
    const page = open({ selectedId: projectBoxId(id('P', index)), about: null });
    expect(page.all('.wg-details .wg-facts')).toHaveLength(1);
    expect(page.has('Show only this')).toBe(true);
  });

  it('shows what a group holds', () => {
    const page = open({ groupBy: 'program', selectedId: `program:${id('G', 1)}` });
    expect(page.texts('.wg-details-title')).toEqual(['Events']);
    page.press('Show only this');
    expect(page.call).toHaveBeenCalledWith(
      'view_work_graph',
      expect.objectContaining({ scope: { kind: 'program', id: id('G', 1) } }),
    );
  });

  it('bends a line around the Tasks between its ends', () => {
    const link = (from: number, to: number) => ({
      kind: 'task',
      blockingId: id('T', from),
      blockedId: id('T', to),
    });
    const graph = WorkGraphOut.parse({
      ...COMPANY,
      // With this many Tasks, Projects are laid out one long row for each chain.
      tasks: Array.from({ length: 40 }, (_, index) => ({
        ...COMPANY.tasks[1],
        id: id('T', index + 10),
        parentTaskId: null,
        projectId: id('P', index < 3 ? 1 : 2),
      })),
      dependencies: [link(10, 11), link(11, 12), link(10, 12)],
    });
    const nothing = { remaining: 0, completed: 0, blocked: 0 };
    const page = open({ graph, counts: nothing });
    expect(page.pen.quadraticCurveTo).toHaveBeenCalled();
    expect(page.texts('.lede')).toEqual(['']);
  });

  it('keeps the middle of the view when the window changes after a move', () => {
    const page = open();
    const place = () => page.all('.wg-label')[0]?.style.transform;
    page.press('Details');
    vi.advanceTimersByTime(600);
    const before = place();
    page.press('Filter');
    vi.advanceTimersByTime(600);
    expect(page.all('.wg-task').length).toBeGreaterThan(0);
    vi.stubGlobal('innerHeight', 500);
    page.press('Filter');
    vi.advanceTimersByTime(600);
    expect(place()).not.toBe(before);
  });

  it('shows no details for something that is not here', () => {
    expect(open({ selectedId: 'gone' }).all('.wg-details')).toHaveLength(0);
  });

  it('shows a few of a long list until the rest is asked for', () => {
    const tasks = Array.from({ length: 12 }, (_, index) => ({
      ...COMPANY.tasks[1],
      id: id('Z', index + 10),
      title: `Lamp ${String(index)}`,
      blocked: false,
    })) as unknown as WorkGraphCardData['graph']['tasks'];
    const page = open({
      graph: { ...COMPANY, tasks, dependencies: [] },
      selectedId: projectBoxId(id('P', 1)),
    });
    const rows = () => page.texts('[aria-label="Not blocked"] .row').length;
    expect(rows()).toBe(5);
    page.press('Show 7 more');
    expect(rows()).toBe(12);
  });

  it('lists groups on a phone, then what is in them', () => {
    const page = open({ groupBy: 'program' }, 380);
    page.press('Programs');
    const row = (name: string) =>
      page.all('.wg-row').find((node) => node.textContent.includes(name));
    row('Events')?.click();
    row('Hall')?.click();
    expect(page.texts('.wg-heading .wg-title')).toEqual(['Hall']);
    expect(page.texts('.wg-back-row')).toEqual(['Events']);
    page.press('Back');
    expect(page.texts('.wg-back-row')).toEqual(['Everything']);
  });
});

it('draws a Project of two Initiatives once, and names the other one', () => {
  const { boxes } = modelBy('initiative');
  const food = [...boxes.values()].filter((box) => box.title === 'Food');

  expect(food).toHaveLength(1);
  expect(food[0]?.alsoIn).toEqual(['Friends']);
  expect([...boxes.values()].find((box) => box.title === 'Music')?.alsoIn).toEqual([]);
});
