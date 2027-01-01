/** The words on the map in a card. What they say and where they go comes from `../labels`. */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { MapItem } from '@docket/work/work-graph-map';

import {
  blockerText,
  fitBox,
  frameOf,
  type LabelFrame,
  labelItems,
  type LabelView,
  type PlacedBox,
  placeBox,
  progressText,
  taskLines,
} from '../labels';
import type { GraphBoxInfo } from '../model';
import { fitTitle, topPadding } from '../text';
import type { CardHost } from './host';

/** What the labels need besides where the camera is. */
export interface LabelScene extends LabelView {
  readonly personName: (actorId: string) => string | null;
  readonly selectedId: string | null;
}

/** How to fill a label. `key` changes only when the words do, so panning rewrites nothing. */
interface LabelContent {
  readonly key: string;
  readonly className: string;
  readonly spoken: string;
  readonly fill: (label: HTMLElement) => void;
}

interface DrawnLabel {
  readonly node: HTMLButtonElement;
  key: string;
}

/** A title cut to a number of whole lines. */
export function clampedTitle(host: CardHost, title: string, lines: number): HTMLElement {
  const node = host.el('span', 'wg-title', title);
  node.style.webkitLineClamp = String(lines);
  return node;
}

/** How much of a box is finished, or null before the first Task is done. */
export function progressBar(host: CardHost, box: GraphBoxInfo): HTMLElement | null {
  if (box.completed === 0 || box.total === 0) return null;
  const bar = host.el('span', 'wg-progress');
  const done = host.el('span', 'wg-progress-done');
  done.style.width = `${String((box.completed / box.total) * 100)}%`;
  bar.append(done);
  return bar;
}

function boxContent(host: CardHost, placed: PlacedBox): LabelContent {
  const { box, large, whole, frame } = placed;
  const progress = progressText(box);
  const { rows, names, titleLines } = fitBox(placed, frame.height);
  const said = progress !== null && rows >= titleLines ? progress : null;
  const solid = frame.opacity === 1 ? ' wg-solid' : '';
  return {
    key: JSON.stringify([box.title, said, rows >= 2, names, titleLines, solid, whole, large]),
    className: `wg-label wg-box${large ? ' wg-large' : ''}${solid}`,
    spoken: [box.title, progress].filter(Boolean).join('. '),
    fill: (label) => {
      label.append(clampedTitle(host, box.title, titleLines));
      if (said !== null) label.append(host.el('span', 'wg-line', said));
      const bar = rows >= 2 ? progressBar(host, box) : null;
      if (bar !== null) label.append(bar);
      for (const name of names) label.append(host.el('span', 'wg-line', name));
    },
  };
}

const isQuiet = (task: WorkGraphTask) =>
  task.blocked || task.category === 'completed' || task.category === 'canceled';

function taskContent(
  host: CardHost,
  scene: LabelScene,
  task: WorkGraphTask,
  frame: LabelFrame,
): LabelContent {
  const lines = taskLines(task, {
    person: task.assigneeId === null ? null : scene.personName(task.assigneeId),
    blocker: blockerText(scene.model, task.id),
    due: task.dueDate === null ? null : host.label(task.dueDate.slice(0, 10)),
  });
  const fit = fitTitle(task.title, { width: frame.width - 44, height: frame.height });
  const extra = lines.slice(0, fit.spareLines);
  const padding = Math.round(topPadding(frame.height, fit.titleLines + extra.length));
  const classes = [
    'wg-label wg-task',
    isQuiet(task) ? 'wg-quiet' : '',
    scene.model.outside.has(task.id) ? 'wg-outside' : '',
    scene.selectedId === task.id ? 'wg-selected' : '',
  ];
  return {
    key: JSON.stringify([task.title, task.category, extra, fit.titleLines, padding]),
    className: classes.filter(Boolean).join(' '),
    spoken: [task.title, ...lines].join('. '),
    fill: (label) => {
      label.style.paddingTop = `${String(padding)}px`;
      const glyph = host.stateGlyph(task.category);
      if (glyph !== null) label.append(glyph);
      const words = host.el('span', 'wg-words');
      words.append(clampedTitle(host, task.title, fit.titleLines));
      for (const line of extra) words.append(host.el('span', 'wg-line', line));
      label.append(words);
    },
  };
}

/** Keeps one element for each label in view, and changes only what moved or changed. */
export class LabelLayer {
  readonly element: HTMLElement;
  private readonly drawn = new Map<string, DrawnLabel>();

  /**
   * @param host - The card's page.
   * @param onChoose - Called when a label is chosen from the keyboard or a screen reader. A pointer
   * goes through the map itself.
   */
  constructor(
    private readonly host: CardHost,
    private readonly onChoose: (id: string) => void,
  ) {
    this.element = host.el('div', 'wg-labels');
  }

  draw(scene: LabelScene): void {
    const seen = new Set<string>();
    const { boxes, tasks } = labelItems(scene);
    for (const item of boxes) this.box(scene, item, seen);
    for (const item of tasks) this.task(scene, item, seen);
    for (const [id, { node }] of this.drawn) {
      if (seen.has(id)) continue;
      node.remove();
      this.drawn.delete(id);
    }
  }

  private box(scene: LabelScene, item: MapItem, seen: Set<string>): void {
    const placed = placeBox(scene, item);
    if (placed === null) return;
    seen.add(item.id);
    this.put(item.id, placed.frame, boxContent(this.host, placed));
  }

  private task(scene: LabelScene, item: MapItem, seen: Set<string>): void {
    const task = scene.model.tasks.get(item.id);
    const frame = frameOf(scene, item, scene.detail.tasks);
    if (task === undefined || frame === null) return;
    seen.add(item.id);
    this.put(item.id, frame, taskContent(this.host, scene, task, frame));
  }

  private put(id: string, frame: LabelFrame, content: LabelContent): void {
    const label = this.drawn.get(id) ?? this.add(id);
    const { node } = label;
    if (label.key !== content.key) {
      node.replaceChildren();
      content.fill(node);
      node.setAttribute('aria-label', content.spoken);
      label.key = content.key;
    }
    if (node.className !== content.className) node.className = content.className;
    const { style } = node;
    style.transform = `translate(${frame.x.toFixed(1)}px, ${frame.y.toFixed(1)}px)`;
    style.width = `${frame.width.toFixed(1)}px`;
    style.height = `${frame.height.toFixed(1)}px`;
    style.opacity = frame.opacity.toFixed(3);
  }

  private add(id: string): DrawnLabel {
    const node = document.createElement('button');
    node.type = 'button';
    node.dataset['graphItem'] = id;
    node.addEventListener('click', () => {
      this.onChoose(id);
    });
    this.element.append(node);
    const label = { node, key: '' };
    this.drawn.set(id, label);
    return label;
  }
}
