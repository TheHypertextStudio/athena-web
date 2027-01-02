import { describe, expect, it } from 'vitest';

import type { Camera } from '../src/camera';
import { highlightFor } from '../src/highlight';
import type { ScreenRect } from '../src/lines';
import type { WorkGraphModel } from '../src/model';
import {
  GRAPH_COLOR_TOKENS,
  type GraphColors,
  groupCorner,
  paintWorkGraph,
  readGraphColors,
} from '../src/paint';

import { field, id, largeMap, mapOf, modelOf, VIEW } from './fixture';

const COLORS: GraphColors = {
  group: 'group',
  container: 'container',
  open: 'open',
  blocked: 'blocked',
  completed: 'completed',
  line: 'line',
  bright: 'bright',
};

/** One shape put on the canvas, with the pen as it was. */
interface Mark {
  readonly kind: 'fill' | 'stroke';
  readonly color: string;
  readonly alpha: number;
}

/** A canvas that writes down what is painted. */
function recorder() {
  const marks: Mark[] = [];
  const dashed: number[][] = [];
  const pen = { fillStyle: '', strokeStyle: '', globalAlpha: 1, lineWidth: 1 };
  const nothing = () => undefined;
  const context = Object.assign(pen, {
    setTransform: nothing,
    clearRect: nothing,
    beginPath: nothing,
    moveTo: nothing,
    lineTo: nothing,
    roundRect: nothing,
    bezierCurveTo: nothing,
    quadraticCurveTo: nothing,
    arcTo: nothing,
    setLineDash: (dash: number[]) => {
      if (dash.length > 0) dashed.push(dash);
    },
    fill: () => marks.push({ kind: 'fill', color: pen.fillStyle, alpha: pen.globalAlpha }),
    stroke: () => marks.push({ kind: 'stroke', color: pen.strokeStyle, alpha: pen.globalAlpha }),
  });
  const canvas = document.createElement('canvas');
  Object.defineProperty(canvas, 'getContext', { value: () => context });
  return { canvas, marks, dashed };
}

/** What to paint, when it is not the plain view. */
interface PaintOptions {
  readonly selectedId?: string;
  readonly model?: WorkGraphModel;
}

/** Paint a view of the small graph and return the marks. */
function paint(camera: Camera, options: PaintOptions = {}) {
  const model = options.model ?? modelOf();
  const selectedId = options.selectedId ?? null;
  const map = mapOf(model);
  const { canvas, marks, dashed } = recorder();
  const frame = {
    model,
    map,
    camera,
    selectedId,
    highlight: highlightFor(model, map, selectedId),
    width: VIEW.width,
    height: VIEW.height,
    moving: false,
    place: (item: ScreenRect) => ({
      x: item.x * camera.zoom + camera.x,
      y: item.y * camera.zoom + camera.y,
      width: item.width * camera.zoom,
      height: item.height * camera.zoom,
    }),
  };
  paintWorkGraph(canvas, frame, COLORS);
  return { canvas, marks, dashed };
}

const count = (marks: readonly Mark[], color: string) =>
  marks.filter((mark) => mark.color === color && mark.kind === 'fill').length;

it('rounds a group around the corner of what is in it', () => {
  expect(groupCorner({ compact: false }, 0.1)).toBe(21);
  expect(groupCorner({ compact: false }, 1)).toBe(32);
});

describe('painting the graph', () => {
  it('colours Task blocks by whether they can be worked on', () => {
    const { marks, canvas } = paint({ x: 0, y: 0, zoom: 0.25 });

    expect(count(marks, 'container')).toBe(2);
    expect(count(marks, 'open')).toBe(2);
    expect(count(marks, 'blocked')).toBe(3);
    expect(canvas.width).toBe(VIEW.width);
  });

  it('leaves Tasks to their labels once they can be read', () => {
    const { marks } = paint({ x: 0, y: 0, zoom: 1 });

    expect(count(marks, 'open')).toBe(0);
    expect(count(marks, 'line')).toBeGreaterThan(0);
  });

  it('paints nothing that is off the screen', () => {
    expect(paint({ x: -90000, y: -90000, zoom: 0.25 }).marks).toEqual([]);
  });

  it('draws only the lines of the selected Task', () => {
    const { marks } = paint({ x: 0, y: 0, zoom: 1 }, { selectedId: id('T', 1) });
    const faint = marks.filter((mark) => mark.kind === 'stroke' && mark.color === 'line');

    expect(marks.some((mark) => mark.color === 'bright')).toBe(true);
    expect(faint.some((mark) => mark.alpha < 0.2)).toBe(false);
  });

  it('outlines a selected Project', () => {
    const selectedId = `project:${id('P', 1)}`;
    const { marks } = paint({ x: 0, y: 0, zoom: 0.25 }, { selectedId });

    expect(marks).toContainEqual({ kind: 'stroke', color: 'bright', alpha: 1 });
  });

  it('draws work from outside the view as an outline', () => {
    const model = modelOf({ filters: [{ field: 'project', op: 'eq', value: id('P', 2) }] });
    const { marks } = paint({ x: 0, y: 0, zoom: 0.25 }, { model });

    // The headline can be worked on, the website cannot, and the blockers are only outlined.
    expect([count(marks, 'open'), count(marks, 'blocked')]).toEqual([1, 1]);
  });

  it('keeps that outline when Tasks can be read', () => {
    const model = modelOf({ filters: [{ field: 'project', op: 'eq', value: id('P', 2) }] });

    expect(paint({ x: 0, y: 0, zoom: 1 }, { model }).dashed.length).toBeGreaterThan(0);
    expect(paint({ x: 0, y: 0, zoom: 1 }).dashed).toEqual([]);
  });

  it('draws the group behind its Projects', () => {
    const { marks } = paint(
      { x: 0, y: 0, zoom: 0.5 },
      { model: modelOf({ groupBy: field('initiative') }) },
    );
    const colors = marks.map((mark) => mark.color);

    expect(colors.indexOf('group')).toBeLessThan(colors.indexOf('container'));
  });

  it('paints groups and the lines between them when a large graph is far away', () => {
    const map = largeMap(40);
    const { canvas, marks } = recorder();
    const camera = { x: 0, y: 0, zoom: 0.05 };
    paintWorkGraph(
      canvas,
      {
        model: modelOf(),
        map,
        camera,
        highlight: null,
        selectedId: null,
        width: 5000,
        height: 5000,
        moving: false,
        place: (item) => item,
      },
      COLORS,
    );

    expect(new Set(marks.map((mark) => mark.color))).toEqual(new Set(['line', 'group']));
  });

  it('keeps the line between two Projects once their Tasks can be read', () => {
    const strokes = (zoom: number) =>
      paint({ x: 0, y: 0, zoom }).marks.filter(
        (mark) => mark.kind === 'stroke' && mark.color === 'line' && mark.alpha === 1,
      ).length;

    expect(strokes(0.25)).toBeGreaterThan(0);
    expect(strokes(1)).toBeGreaterThanOrEqual(strokes(0.25));
  });

  it('reads its colours from the theme', () => {
    const host = document.createElement('div');
    for (const [name, token] of Object.entries(GRAPH_COLOR_TOKENS)) {
      host.style.setProperty(token, name === 'bright' ? 'rgb(1, 2, 3)' : 'gray');
    }
    document.body.append(host);

    expect(readGraphColors(host)).toMatchObject({ bright: 'rgb(1, 2, 3)', group: 'gray' });
    host.remove();
  });
});
