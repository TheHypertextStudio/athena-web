/** A card's page without an assistant, for tests of the graph on it. */
import { vi } from 'vitest';

import { WORK_GRAPH_META_KEY, type WorkGraphCardData } from '../src/card-data';
import type {
  ButtonOptions,
  CardHost,
  HeaderOptions,
  HostContext,
  SectionOptions,
  TabOption,
  ToolResult,
} from '../src/card/host';
import { GRAPH, id, ORG } from './fixture';

/** One graph as the server sends it. */
export const cardData = (facts: Partial<WorkGraphCardData> = {}): WorkGraphCardData => ({
  orgId: ORG,
  workspace: 'Studio',
  about: { kind: 'initiative', id: id('N', 1), title: 'Launch' },
  show: 'remaining',
  groupBy: null,
  filters: [],
  search: '',
  selectedId: null,
  level: null,
  holds: 'all',
  counts: { remaining: 5, completed: 0, blocked: 3 },
  graph: GRAPH,
  names: {
    people: [{ id: id('A', 1), name: 'Dana Reyes' }],
    teams: [{ id: id('M', 1), name: 'Product' }],
    labels: [],
  },
  waiting: {},
  href: '/orgs/org_1/graph',
  ...facts,
});

/** A tool result with a graph in it. */
export const resultWith = (data: WorkGraphCardData): ToolResult => ({
  _meta: { [WORK_GRAPH_META_KEY]: data },
});

const el = (tag: string, className = '', text = ''): HTMLElement => {
  const node = document.createElement(tag);
  node.className = className;
  node.textContent = text;
  return node;
};

function button(text: string, onClick: () => void, options: ButtonOptions = {}) {
  const node = el('button', '', text);
  if (options.label !== undefined) node.setAttribute('aria-label', options.label);
  node.addEventListener('click', onClick);
  return node;
}

function header({ title, lede = '', actions = [] }: HeaderOptions): HTMLElement {
  const node = el('header');
  node.append(el('h1', 'title', title), el('p', 'lede', lede));
  node.append(...actions.filter((action) => action !== null));
  return node;
}

function section({ label = '' }: SectionOptions) {
  const node = el('section');
  node.setAttribute('aria-label', label);
  const body = el('div');
  node.append(body);
  return { node, body };
}

function tabs(
  options: readonly TabOption[],
  current: string | null,
  onSelect: (value: string) => void,
  label: string,
): HTMLElement {
  const node = el('div', 'tabs');
  node.setAttribute('aria-label', label);
  for (const option of options) {
    const tab = button(option.label, () => {
      onSelect(option.value);
    });
    tab.setAttribute('aria-pressed', String(option.value === current));
    node.append(tab);
  }
  return node;
}

function search(label: string, value: string, onInput: (value: string) => void): HTMLElement {
  const node = el('label', 'search');
  const input = document.createElement('input');
  input.setAttribute('aria-label', label);
  input.value = value;
  input.addEventListener('input', () => {
    onInput(input.value);
  });
  node.append(input);
  return node;
}

/** Ways to read a page and to use it the way a person does. */
function reader(canvas: HTMLElement) {
  const all = (selector: string) => [...canvas.querySelectorAll<HTMLElement>(selector)];
  const named = (name: string) =>
    all('button').find(
      (node) => node.getAttribute('aria-label') === name || node.textContent === name,
    );
  return {
    all,
    has: (name: string) => named(name) !== undefined,
    texts: (selector: string) => all(selector).map((node) => node.textContent),
    /** Press a button by its name, or fail when there is none. */
    press: (name: string) => {
      const node = named(name);
      if (node === undefined) throw new Error(`No button called ${name}`);
      node.click();
    },
    type: (label: string, value: string) => {
      const input = canvas.querySelector<HTMLInputElement>(`input[aria-label="${label}"]`);
      if (input === null) throw new Error(`No field called ${label}`);
      input.value = value;
      input.dispatchEvent(new Event('input'));
    },
  };
}

/** The settings of a test's page. */
export interface PageOptions {
  readonly width?: number;
  readonly fullscreen?: boolean;
  readonly canExpand?: boolean;
  readonly maxHeight?: number;
}

/** Make a page to put a graph on, with the calls it makes recorded. */
export function cardPage(options: PageOptions = {}) {
  const { width = 900, canExpand = true, maxHeight } = options;
  let fullscreen = options.fullscreen ?? false;
  const canvas = el('main');
  document.body.replaceChildren(canvas);
  vi.spyOn(Element.prototype, 'clientWidth', 'get').mockReturnValue(width);
  const call = vi.fn<CardHost['call']>();
  const link = vi.fn<CardHost['link']>();
  const notice = vi.fn<CardHost['notice']>();
  const updateContext = vi.fn<CardHost['updateContext']>(() => Promise.resolve());
  const requestDisplayMode = vi.fn(() => Promise.resolve('fullscreen'));
  const hostContext: HostContext =
    maxHeight === undefined ? {} : { containerDimensions: { maxHeight } };
  const host: CardHost = {
    get fullscreen() {
      return fullscreen;
    },
    hostContext,
    result: {},
    el,
    header,
    button,
    iconOnly: (_icon, label, onClick) => button('', onClick, { label }),
    stateGlyph: (category) => el('i', category),
    priorityGlyph: (priority) => el('i', priority),
    kindIcon: (kind) => el('i', kind),
    section,
    row: ({ title, meta = [], anchor }) => {
      const node = el('div', 'row');
      if (anchor != null) node.append(anchor);
      node.append(el('span', '', title), ...meta.map((text) => el('span', '', text)));
      return node;
    },
    actionRow: (node, label, _hint, onAct) => {
      const row = button('', onAct, { label });
      row.append(node);
      return row;
    },
    tabs,
    search,
    filterChip: (_icon, text, onClear) => button(text, onClear, { label: `Remove ${text}` }),
    footer: (actions) => {
      const node = el('footer');
      node.append(...actions.filter((action) => action !== null));
      return node;
    },
    canvas: () => {
      canvas.replaceChildren();
      return canvas;
    },
    label: (value) => value,
    call,
    link,
    notice,
    updateContext,
    canDisplay: () => canExpand,
    requestDisplayMode,
  };
  return {
    host,
    canvas,
    call,
    link,
    notice,
    updateContext,
    requestDisplayMode,
    ...reader(canvas),
    setFullscreen: (next: boolean) => {
      fullscreen = next;
    },
  };
}

/**
 * Stand in for what a browser has and a test does not: a canvas, frames of time and settings.
 *
 * @returns the pen, which records the curves it draws.
 */
export function fakeBrowser(reducedMotion = false) {
  vi.useFakeTimers({
    toFake: [
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'performance',
      'setTimeout',
      'clearTimeout',
    ],
  });
  const pen = { quadraticCurveTo: vi.fn() };
  const context = new Proxy(pen, {
    get: (target, name) => {
      if (name === 'quadraticCurveTo') return target.quadraticCurveTo;
      return name === 'measureText'
        ? (text: string) => ({ width: text.length * 7 })
        : () => undefined;
    },
    set: () => true,
  });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(context as unknown as never);
  vi.stubGlobal('matchMedia', () => ({ matches: reducedMotion }));
  Element.prototype.setPointerCapture = () => undefined;
  return pen;
}
