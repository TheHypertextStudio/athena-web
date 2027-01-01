import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { WorkGraphCardData } from '../src/card-data';
import { createWorkGraphCard } from '../src/card/index';

import { cardData, cardPage, fakeBrowser, type PageOptions, resultWith } from './card-host';
import { GRAPH, id } from './fixture';

const PHONE = { width: 380 };
const project = (index: number) => `project:${id('P', index)}`;

/** Open a graph on a page. */
function open(options: PageOptions = {}, facts: Partial<WorkGraphCardData> = {}) {
  const page = cardPage(options);
  const card = createWorkGraphCard(page.host);
  expect(card.show(resultWith(cardData(facts)))).toBe(true);
  vi.advanceTimersByTime(600);
  const label = (itemId: string) => {
    const node = page.canvas.querySelector<HTMLElement>(`[data-graph-item="${itemId}"]`);
    if (node === null) throw new Error(`Nothing drawn for ${itemId}`);
    return node;
  };
  return { ...page, card, label };
}

/** Let an answered call reach the page, and everything it moved come to rest. */
const settle = async () => {
  await vi.advanceTimersByTimeAsync(600);
};

beforeEach(() => {
  fakeBrowser();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  document.head.replaceChildren();
});

describe('a graph in a wide card', () => {
  it('says what it is about and how far it has got', () => {
    const { texts } = open();
    expect(texts('.title')).toEqual(['Launch']);
    expect(texts('.lede')).toEqual(['5 tasks, 3 blocked']);
    const done = open({}, { counts: { remaining: 1, completed: 3, blocked: 0 } });
    expect(done.texts('.lede')).toEqual(['3 of 4 done']);
  });

  it('names the workspace when it is about everything', () => {
    expect(open({}, { about: null }).texts('.title')).toEqual(['Studio']);
  });

  it('draws the Projects and zooms to their Tasks', () => {
    const { press, texts, all } = open();
    expect(texts('.wg-box .wg-title')).toContain('App');
    press('Details');
    vi.advanceTimersByTime(600);
    expect(all('.wg-task').length).toBeGreaterThan(0);
    press('Show everything');
    vi.advanceTimersByTime(600);
    expect(texts('.wg-box .wg-title')).toEqual(expect.arrayContaining(['App', 'Website']));
  });

  it('shows what blocks a Task, follows it, and tells the assistant', () => {
    const { press, label, texts, canvas, updateContext } = open();
    press('Details');
    vi.advanceTimersByTime(600);
    label(id('T', 2)).click();
    expect(texts('.wg-details-title')).toEqual(['Publish the app']);
    expect(canvas.querySelector('[aria-label="Blocked by"]')?.textContent).toContain(
      'Sign the release',
    );
    expect(updateContext).toHaveBeenLastCalledWith({
      structuredContent: expect.objectContaining({
        selected: { kind: 'task', id: id('T', 2), title: 'Publish the app' },
      }),
    });
    press('Sign the release');
    expect(texts('.wg-details-title')).toEqual(['Sign the release']);
    press('Close details');
    expect(texts('.wg-details-title')).toEqual([]);
  });

  it('says when a Task also blocks work that is not here', () => {
    const { press, label, texts } = open({}, { waiting: { [id('T', 1)]: 3, [id('T', 2)]: 1 } });
    press('Details');
    vi.advanceTimersByTime(600);
    label(id('T', 1)).click();
    expect(texts('.wg-elsewhere')).toEqual(['Blocks 2 more outside this view']);
    press('Publish the app');
    expect(texts('.wg-elsewhere')).toEqual([]);
  });

  it('shows a Project with what is ready in it, and opens it in Docket', () => {
    const { label, texts, canvas, press, link } = open();
    label(project(1)).click();
    expect(texts('.wg-details-title')).toEqual(['App']);
    expect(canvas.querySelector('[aria-label="Not blocked"]')?.textContent).toContain(
      'Sign the release',
    );
    press('Open in Docket');
    expect(link).toHaveBeenLastCalledWith('/orgs/org_1/graph');
    canvas.querySelector<HTMLElement>('.wg-details footer button')?.click();
    expect(link).toHaveBeenLastCalledWith(expect.stringContaining(id('P', 1)));
  });

  it('goes into one Project and back out', async () => {
    const { label, press, call, texts, has } = open();
    label(project(1)).click();
    call.mockResolvedValue(
      resultWith(cardData({ about: { kind: 'project', id: id('P', 1), title: 'App' } })),
    );
    press('Show only this');
    await settle();
    expect(call).toHaveBeenCalledWith(
      'view_work_graph',
      expect.objectContaining({ scope: { kind: 'project', id: id('P', 1) }, filters: [] }),
    );
    expect(texts('.title')).toEqual(['App']);
    press('Back');
    await settle();
    expect(texts('.title')).toEqual(['Launch']);
    expect(has('Back')).toBe(false);
  });

  it('asks for completed work, and says so when that fails', async () => {
    const { press, call, notice, texts } = open();
    call.mockResolvedValueOnce({ isError: true });
    press('Show completed');
    await settle();
    expect(notice).toHaveBeenLastCalledWith(expect.stringContaining('Try again'), 'error');
    call.mockResolvedValueOnce(
      resultWith(cardData({ show: 'all', counts: { remaining: 1, completed: 1, blocked: 0 } })),
    );
    press('Show completed');
    await settle();
    expect(call).toHaveBeenLastCalledWith(
      'view_work_graph',
      expect.objectContaining({ show: 'all' }),
    );
    expect(texts('.lede')).toEqual(['1 of 2 done']);
  });

  it('opens at the level that was asked for', () => {
    const { all } = open({}, { level: 'details' });
    expect(all('.wg-task').length).toBeGreaterThan(0);
  });

  it('answers to the keyboard, the wheel and a pointer', () => {
    const { all, texts, label } = open({ fullscreen: true });
    const [map] = all('.wg-map');
    if (map === undefined) throw new Error('There is no map');
    const place = () => label(project(1)).style.transform;
    const send = (event: Event) => {
      map.dispatchEvent(event);
      vi.advanceTimersByTime(50);
    };
    const start = place();
    send(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    const panned = place();
    expect(panned).not.toBe(start);
    send(new WheelEvent('wheel', { deltaY: 40, cancelable: true }));
    expect(place()).not.toBe(panned);
    send(new KeyboardEvent('keydown', { key: 'a' }));
    label(project(1)).click();
    expect(texts('.wg-details-title')).toEqual(['App']);
    send(new KeyboardEvent('keydown', { key: 'Escape' }));
    expect(texts('.wg-details-title')).toEqual([]);

    const pointer = (type: string, x: number) => {
      send(new PointerEvent(type, { pointerId: 1, button: 0, clientX: x, clientY: 5 }));
    };
    const before = place();
    pointer('pointerdown', 0);
    pointer('pointermove', 60);
    pointer('pointercancel', 60);
    expect(place()).not.toBe(before);
  });

  it('zooms into what is tapped, and all the way into a Task that is tapped twice', () => {
    const { all, label, texts } = open();
    const [map] = all('.wg-map');
    const [x = 0, y = 0] = [...label(project(1)).style.transform.matchAll(/-?[\d.]+/g)].map(Number);
    const zoomed = () => all('.wg-task').length;
    const tap = () => {
      for (const type of ['pointerdown', 'pointerup']) {
        map?.dispatchEvent(
          new PointerEvent(type, { pointerId: 1, button: 0, clientX: x + 6, clientY: y + 6 }),
        );
      }
    };
    tap();
    expect(texts('.wg-details-title')).toEqual(['App']);
    vi.advanceTimersByTime(600);
    expect(zoomed()).toBeGreaterThan(0);
    const pressed = () =>
      all('[aria-label="Zoom to"] button')
        .filter((node) => node.getAttribute('aria-pressed') === 'true')
        .map((node) => node.textContent);
    expect(pressed()).toEqual(['Tasks']);
    label(id('T', 1)).click();
    label(id('T', 1)).click();
    vi.advanceTimersByTime(600);
    expect(texts('.wg-details-title')).toEqual(['Sign the release']);
    expect(pressed()).toEqual(['Details']);
  });

  it('lets a plain wheel scroll the conversation', () => {
    const { all } = open();
    const event = new WheelEvent('wheel', { deltaY: 40, cancelable: true });
    all('.wg-map')[0]?.dispatchEvent(event);
    expect(event.defaultPrevented).toBe(false);
  });

  it('stays within the height an assistant allows', () => {
    const { all } = open({ maxHeight: 400 });
    expect(parseFloat(all('.wg-map')[0]?.style.height ?? '')).toBeLessThanOrEqual(240);
  });

  it('draws again for a new size and not otherwise', () => {
    const { card, all, setFullscreen } = open();
    card.mode();
    const [first] = all('.wg-tools');
    card.mode();
    expect(all('.wg-tools')[0]).toBe(first);
    setFullscreen(true);
    expect(card.mode()).toBe(true);
    expect(all('.wg-tools')[0]).not.toBe(first);
    window.dispatchEvent(new Event('resize'));
    vi.advanceTimersByTime(50);
    expect(card.active).toBe(true);
  });
});

describe('filtering and grouping', () => {
  it('filters by a field and removes the filter again', () => {
    const { press, texts, has } = open({ fullscreen: true });
    press('Filter');
    press('Blocked');
    press('Not blocked');
    expect(texts('.wg-filters button')).toEqual(['Blocked: Not blocked']);
    press('Remove Blocked: Not blocked');
    expect(texts('.wg-filters button')).toEqual([]);
    press('Filter');
    expect(has('Priority')).toBe(false);
  });

  it('groups by a field and stops again', () => {
    const { press, texts } = open({ fullscreen: true });
    press('Group by');
    press('Status');
    vi.advanceTimersByTime(600);
    expect(texts('[aria-label="Zoom to"] button')).not.toContain('Projects');
    expect(texts('.wg-box .wg-title')).toContain('In Progress');
    press('Nothing');
    vi.advanceTimersByTime(600);
    expect(texts('.wg-box .wg-title')).toContain('App');
  });

  it('searches after a pause in typing, and offers a way out when nothing is left', () => {
    const { type, press, texts, canvas } = open({ fullscreen: true });
    canvas.querySelector('input')?.focus();
    type('Search this graph', 'zeppelin');
    vi.advanceTimersByTime(100);
    expect(texts('.wg-empty')).toEqual([]);
    vi.advanceTimersByTime(300);
    expect(texts('.wg-empty')[0]).toContain('No work matches these filters');
    press('Clear filters');
    expect(texts('.wg-empty')).toEqual([]);
  });

  it('searches the options of a field that has many', () => {
    const people = Array.from({ length: 30 }, (_, index) => ({
      id: `person_${String(index)}`,
      name: `Person ${String(index)}`,
    }));
    const { press, type, texts } = open(
      { fullscreen: true },
      { names: { people, teams: [], labels: [] } },
    );
    press('Filter');
    press('Assignee');
    expect(texts('.wg-options button')).toHaveLength(24);
    type('Search assignee', 'person 29');
    expect(texts('.wg-options button')).toEqual(['Person 29']);
    type('Search assignee', 'nobody like this');
    expect(texts('.wg-options')).toEqual(['Nothing found']);
  });

  it('asks the server when only part of the work is here', async () => {
    const { press, call } = open({ fullscreen: true }, { holds: 'filtered' });
    call.mockResolvedValue(resultWith(cardData()));
    press('Filter');
    press('Blocked');
    press('Not blocked');
    await settle();
    expect(call).toHaveBeenCalledWith(
      'view_work_graph',
      expect.objectContaining({ filters: [{ field: 'blocked', values: ['no'], not: false }] }),
    );
  });

  it('says when there is no open work, and offers the completed work', () => {
    const nothing = { ...GRAPH, tasks: [], projects: [], dependencies: [] };
    const { texts, press, call } = open({}, { graph: nothing });
    expect(texts('.wg-empty')[0]).toContain('No open work here');
    call.mockResolvedValue({ isError: true });
    press('Show completed');
    expect(call).toHaveBeenCalledOnce();
  });
});

describe('a graph on a phone', () => {
  it('lists the Projects, goes into one, and comes back out', () => {
    const { label, press, texts, all, canvas } = open(PHONE);
    expect(all('.wg-map')).toHaveLength(0);
    press('Projects');
    label(project(1)).click();
    expect(texts('.wg-heading .wg-title')).toEqual(['App']);
    expect(canvas.querySelector('[aria-label="Zoom to"] [aria-pressed="true"]')?.textContent).toBe(
      'Tasks',
    );
    press('Back');
    expect(texts('.wg-row .wg-title')).toEqual(expect.arrayContaining(['App', 'Website']));
  });

  it('puts details in the list’s place', () => {
    const { press, label, texts, all } = open(PHONE);
    press('Tasks');
    label(id('T', 4)).click();
    expect(texts('.wg-details-title')).toEqual(['Open the website']);
    expect(all('.wg-row')).toHaveLength(0);
    press('Close details');
    expect(all('.wg-row').length).toBeGreaterThan(0);
  });

  it('shows the work around one Task', async () => {
    const { press, label, call, has } = open(PHONE);
    press('Tasks');
    label(id('T', 2)).click();
    const about = { kind: 'task' as const, id: id('T', 2), title: 'Publish the app' };
    call.mockResolvedValue(resultWith(cardData({ about, selectedId: id('T', 2) })));
    press('Show only related');
    await settle();
    expect(call).toHaveBeenCalledWith(
      'view_work_graph',
      expect.objectContaining({ scope: { kind: 'task', id: id('T', 2) } }),
    );
    expect(has('Show only related')).toBe(false);
  });

  const many = {
    ...GRAPH,
    tasks: Array.from({ length: 30 }, (_, index) => ({
      ...GRAPH.tasks[0],
      id: id('Z', index + 10),
      title: `Task ${String(index)}`,
    })) as unknown as WorkGraphCardData['graph']['tasks'],
    dependencies: [],
  };

  it('stays short, and shows every row in full screen', () => {
    const { press, all, requestDisplayMode } = open(PHONE, { graph: many });
    press('Tasks');
    const short = all('.wg-row').length;
    expect(short).toBeLessThan(30);
    press('Show all 30');
    expect(requestDisplayMode).toHaveBeenCalledWith('fullscreen');
  });

  it('shows every row in place when there is no full screen', () => {
    const { press, all } = open({ ...PHONE, canExpand: false }, { graph: many });
    press('Tasks');
    press('Show all 30');
    expect(all('.wg-row')).toHaveLength(30);
  });

  it('asks for the Tasks of a Project when only the Projects are here', async () => {
    const graph = { ...GRAPH, tasks: [], dependencies: [] };
    const { label, call, press } = open(PHONE, { holds: 'projects', graph });
    call.mockResolvedValue(resultWith(cardData()));
    label(project(1)).click();
    await settle();
    expect(call).toHaveBeenCalledWith(
      'view_work_graph',
      expect.objectContaining({ scope: { kind: 'project', id: id('P', 1) } }),
    );
    press('Back');
  });
});

describe('opening a graph', () => {
  it('opens from another card and returns to it', async () => {
    const page = cardPage();
    const card = createWorkGraphCard(page.host);
    const onBack = vi.fn();
    page.call.mockResolvedValue(resultWith(cardData()));
    await card.open({ scope: { kind: 'project', id: id('P', 1) }, onBack });
    expect(card.active).toBe(true);
    page.press('Back');
    expect(onBack).toHaveBeenCalledOnce();
    expect(card.active).toBe(false);
    expect(card.mode()).toBe(false);
  });

  it('stays where it was when the graph cannot be read', async () => {
    const page = cardPage();
    const card = createWorkGraphCard(page.host);
    page.call.mockRejectedValue(new Error('offline'));
    await card.open({ orgId: 'org_1', scope: { kind: 'project', id: 'x' }, onBack: vi.fn() });
    expect(card.active).toBe(false);
  });

  const answer = {
    structuredContent: {
      workspace: 'Studio',
      about: { kind: 'project', title: 'App' },
      counts: { remaining: 2, completed: 1 },
      next: [
        { title: 'Sign the release', status: 'Todo', project: 'App', href: '/a' },
        { title: 'Rest', status: 'Todo', project: null, href: '/b' },
      ],
      href: '/graph',
    },
  };

  it('shows the short answer when an assistant drops the graph, and asks for it once', async () => {
    const page = cardPage();
    const card = createWorkGraphCard(page.host);
    page.call.mockRejectedValue(new Error('not allowed'));
    await card.start(answer, { about: 'App' });
    expect(page.call).toHaveBeenCalledExactlyOnceWith('view_work_graph', { about: 'App' });
    expect(page.canvas.textContent).toContain('1 of 3 done');
    page.press('Open graph in Docket');
    expect(page.link).toHaveBeenCalledWith('/graph');
  });

  it('says what it can with a short answer that is nearly empty', async () => {
    const page = cardPage();
    const card = createWorkGraphCard(page.host);
    page.call.mockResolvedValue({});
    const { structuredContent } = answer;
    await card.start({ structuredContent: { ...structuredContent, about: null, next: [] } }, {});
    expect(page.texts('.title')).toEqual(['Studio']);
    expect(page.all('section')).toHaveLength(0);
    const empty = cardPage();
    empty.call.mockResolvedValue({});
    await createWorkGraphCard(empty.host).start({ structuredContent: { items: [] } }, {});
    await createWorkGraphCard(empty.host).start({}, {});
    expect(empty.canvas.childElementCount).toBe(0);
  });

  it('replaces the short answer with the graph when it comes', async () => {
    const page = cardPage();
    const card = createWorkGraphCard(page.host);
    page.call.mockResolvedValue(resultWith(cardData()));
    await card.start(answer, {});
    expect(card.active).toBe(true);
    await card.start(resultWith(cardData()), {});
    expect(page.call).toHaveBeenCalledOnce();
  });

  it('puts itself where the page looks for it', async () => {
    window.docket = cardPage().host;
    await import('../src/card/entry');
    expect(window.docketGraph.create().active).toBe(false);
  });
});

describe('with less motion', () => {
  it('moves at once', () => {
    fakeBrowser(true);
    const { press, all } = open({ fullscreen: true });
    press('Group by');
    press('Status');
    press('Details');
    vi.advanceTimersByTime(20);
    expect(all('.wg-task').length).toBeGreaterThan(0);
  });
});
