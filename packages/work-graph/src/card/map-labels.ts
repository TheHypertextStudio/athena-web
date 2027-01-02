/** The words on the map in a card. What they say and where they go comes from `../labels`. */
import type { WorkGraphTask } from '@docket/work/work-graph-contract';
import type { MapItem } from '@docket/work/work-graph-map';

import type { FactBook } from '../facts';
import {
  alsoInText,
  fitBox,
  fitTask,
  frameOf,
  type LabelFrame,
  labelItems,
  type LabelView,
  type PlacedBox,
  placeBox,
  progressText,
} from '../labels';
import type { GraphBoxInfo } from '../model';
import { type Stub, stubsFor } from '../stubs';
import { factLine } from './fact-line';
import type { CardHost } from './host';

/** What the labels need besides where the camera is. */
export interface LabelScene extends LabelView {
  readonly book: FactBook;
  readonly selectedId: string | null;
}

/** A title cut to a number of whole lines. */
export function clampedTitle(host: CardHost, title: string, lines: number): HTMLElement {
  const node = host.el('span', 'wg-title', title);
  node.style.webkitLineClamp = String(lines);
  return node;
}

/** How much of a box is finished, or null when it holds no Tasks. */
export function progressBar(host: CardHost, box: GraphBoxInfo): HTMLElement | null {
  if (box.completed === 0) return null;
  const bar = host.el('span', 'wg-progress');
  const done = host.el('span', 'wg-progress-done');
  done.style.width = `${String((box.completed / box.total) * 100)}%`;
  bar.append(done);
  return bar;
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

function boxContent(host: CardHost, placed: PlacedBox): LabelContent {
  const { box, large, whole, frame } = placed;
  const progress = progressText(box);
  const { bar: hasBar, names, titleLines, suffix, below, also } = fitBox(placed, frame);
  const title = suffix === null ? box.title : `${box.title}  ${suffix}`;
  const said = below ? progress : null;
  const solid = frame.opacity === 1 ? ' wg-solid' : '';
  return {
    key: JSON.stringify([
      title,
      said,
      also,
      hasBar,
      names,
      titleLines,
      solid,
      whole,
      large,
      placed.inset,
    ]),
    className: `wg-label wg-box${large ? ' wg-large' : ''}${solid}`,
    spoken: [box.title, progress, alsoInText(box)].filter(Boolean).join('. '),
    fill: (label) => {
      label.style.paddingInline = placed.inset === undefined ? '' : `${String(placed.inset)}px`;
      label.append(clampedTitle(host, title, titleLines));
      if (said !== null) label.append(host.el('span', 'wg-line', said));
      if (also !== null) label.append(host.el('span', 'wg-line', also));
      const bar = hasBar ? progressBar(host, box) : null;
      if (bar !== null) label.append(bar);
      for (const name of names) label.append(host.el('span', 'wg-line', name));
    },
  };
}

const isQuiet = (task: WorkGraphTask) =>
  task.blocked || task.category === 'completed' || task.category === 'canceled';

/** What leads the id of a name at the edge, which goes to its Task. */
export const STUB = 'stub:';

const stubContent = ({ text, spoken }: Stub): LabelContent => ({
  key: text,
  className: 'wg-label wg-stub',
  spoken,
  fill: (label) => {
    label.textContent = text;
  },
});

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
    for (const stub of stubsFor(scene, scene.selectedId)) {
      const id = `${STUB}${stub.id}`;
      seen.add(id);
      this.put(id, { ...stub, opacity: 1 }, stubContent(stub));
    }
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
    // A name at the edge is pressed itself. Every other label lets the press through to the map.
    if (id.startsWith(STUB)) {
      node.addEventListener('pointerdown', (event) => {
        event.stopPropagation();
      });
    }
    this.element.append(node);
    const label = { node, key: '' };
    this.drawn.set(id, label);
    return label;
  }
}

function taskContent(
  host: CardHost,
  scene: LabelScene,
  task: WorkGraphTask,
  frame: LabelFrame,
): LabelContent {
  const { model, book } = scene;
  const selected = scene.selectedId === task.id;
  const room = { width: frame.width - 44, height: frame.height };
  const { titleLines, blocker, blockerLines, facts, padding, spoken } = fitTask(
    { model, book, task, selected },
    room,
  );
  const classes = [
    'wg-label wg-task',
    isQuiet(task) ? 'wg-quiet' : '',
    model.outside.has(task.id) ? 'wg-outside' : '',
    selected ? 'wg-selected' : '',
  ];
  return {
    key: JSON.stringify([
      task.title,
      task.category,
      blocker,
      blockerLines,
      facts,
      titleLines,
      padding,
    ]),
    className: classes.filter(Boolean).join(' '),
    spoken,
    fill: (label) => {
      label.style.paddingTop = `${String(padding)}px`;
      const glyph = host.stateGlyph(task.category);
      if (glyph !== null) label.append(glyph);
      const words = host.el('span', 'wg-words');
      words.append(clampedTitle(host, task.title, titleLines));
      if (blocker !== null) {
        words.append(host.el('span', blockerLines > 1 ? 'wg-line wg-wrap' : 'wg-line', blocker));
      }
      words.append(...facts.map((row) => factLine(host, task, row)));
      label.append(words);
    },
  };
}
