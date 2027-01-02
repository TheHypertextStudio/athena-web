import { describe, expect, it } from 'vitest';

import { type Camera, detailAt, homeCamera } from '../src/camera';
import { highlightFor } from '../src/highlight';
import {
  blockerText,
  fitBox,
  frameOf,
  labelItems,
  type LabelView,
  nameList,
  placeBox,
  progressText,
} from '../src/labels';
import { type GraphBoxInfo, projectBoxId } from '../src/model';

import { id, largeMap, mapOf, modelOf, VIEW } from './fixture';

const app = projectBoxId(id('P', 1));

const boxOf = (facts: Partial<GraphBoxInfo>): GraphBoxInfo => ({
  id: 'box',
  title: 'Box',
  href: null,
  project: null,
  taskIds: [],
  total: 0,
  completed: 0,
  ...facts,
});

/** The small graph as it opens, or from another camera. */
function viewOf(camera?: Camera, selectedId: string | null = null): LabelView {
  const model = modelOf();
  const map = mapOf(model);
  const from = camera ?? homeCamera(map, VIEW);
  return {
    model,
    map,
    camera: from,
    detail: detailAt(map, from.zoom),
    width: VIEW.width,
    height: VIEW.height,
    highlight: highlightFor(model, map, selectedId),
    place: (item) => item,
  };
}

describe('what labels say', () => {
  it('counts Tasks until one is done, and then says how many are', () => {
    expect(progressText(boxOf({}))).toBeNull();
    expect(progressText(boxOf({ total: 1 }))).toBe('1 task');
    expect(progressText(boxOf({ total: 4 }))).toBe('4 tasks');
    expect(progressText(boxOf({ total: 4, completed: 1 }))).toBe('1 of 4 done');
  });

  it('names one blocker and counts the others', () => {
    expect(nameList([])).toBeNull();
    expect(nameList(['One'])).toBe('One');
    expect(nameList(['One', 'Two', 'Three'])).toBe('One and 2 more');
    expect(blockerText(modelOf(), id('T', 4))).toBe('Publish the app and 1 more');
  });
});

describe('where labels go', () => {
  it('lists what a closed box holds in the lines it has room for', () => {
    const inside = ['One', 'Two', 'Three'];
    const words = {
      box: boxOf({ total: 3, completed: 1, title: 'Publish the app everywhere' }),
      large: true,
      whole: true,
      inside,
    };

    expect(fitBox(words, { width: 300, height: 24 + 12 + 80 }).names).toEqual(['One', 'Two']);
    expect(fitBox({ ...words, inside: [] }, { width: 40, height: 200 }).titleLines).toBe(4);
  });

  it('gives a name the lines it needs, and then a bar when there is room under the count', () => {
    const box = boxOf({ title: 'A project with a name on two lines', total: 3, completed: 1 });
    const words = { box, large: false, whole: true, inside: [] };

    expect(fitBox(words, { width: 160, height: 90 })).toMatchObject({ titleLines: 2, bar: true });
    expect(fitBox(words, { width: 160, height: 55 }).bar).toBe(false);
    expect(fitBox({ ...words, box: boxOf({}) }, { width: 160, height: 90 })).toMatchObject({
      titleLines: 1,
      bar: false,
    });
  });

  it('labels the Projects and Tasks on screen, and fades what is not related', () => {
    const view = viewOf(undefined, id('T', 1));
    const { boxes, tasks } = labelItems(view);
    const strength = (task: string) => {
      const item = view.map.items.get(id('T', Number(task)));
      return item === undefined ? null : frameOf(view, item, 1)?.opacity;
    };

    expect(boxes).toHaveLength(2);
    expect(tasks).toHaveLength(5);
    expect(strength('2')).toBe(1);
    expect(strength('5')).toBeLessThan(1);
  });

  it('keeps a heading in view while its box runs off the left edge', () => {
    const start = viewOf();
    const item = start.map.items.get(app);
    if (item === undefined) throw new Error('The Project is not drawn');
    const camera = { x: -item.x - 60, y: 100 - item.y, zoom: 1 };
    const placed = placeBox(viewOf(camera), item);

    expect(placed?.frame.x).toBe(0);
    expect(placed?.whole).toBe(false);
    expect(placeBox(viewOf({ ...camera, x: -90_000 }), item)).toBeNull();
  });

  it('lists only groups when Projects are too small to see', () => {
    const map = largeMap(6);
    const view = { ...viewOf(), map, detail: detailAt(map, 0.05) };

    expect(labelItems(view).boxes.every((item) => item.level === 'group')).toBe(true);
    expect(labelItems(view).tasks).toEqual([]);
  });
});

it('names the other groups a Project is in only where they fit whole', () => {
  const box = boxOf({ total: 4, alsoIn: ['Retention'] });
  const words = { box, large: false, whole: false, inside: [] };

  expect(fitBox(words, { width: 360, height: 60 }).also).toBe('Also in Retention');
  const two = boxOf({ total: 4, alsoIn: ['Retention of every customer', 'Trust'] });
  expect(fitBox({ ...words, box: two }, { width: 300, height: 60 }).also).toBe(
    'Also in 2 other initiatives',
  );
  expect(fitBox(words, { width: 120, height: 60 }).also).toBeNull();
});
