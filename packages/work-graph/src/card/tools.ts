/** The controls over the graph: zoom, what is shown, filters and how it is divided. */
import { optionsFor, type ViewFilterTerm } from '@docket/work/view-fields';

import type { ZoomLevel } from '../camera';
import type { WorkGraphField } from '../catalog';
import { levelLabels } from '../labels';
import type { CardHost } from './host';
import { type CardScene, type CardView, filterHas, filterText, toggleFilter } from './state';

/** Which set of choices is open under the controls. */
export type OpenPanel = 'filter' | 'group' | null;

/** What the controls show and what they do. */
export interface ToolsInput {
  readonly host: CardHost;
  readonly scene: CardScene;
  readonly view: CardView;
  /** What kind of work the graph is about, or null for a whole workspace. */
  readonly aboutKind: string | null;
  readonly showsAll: boolean;
  readonly levels: readonly ZoomLevel[];
  readonly panel: OpenPanel;
  readonly field: string | null;
  /** Whether there is room for search, filters and grouping. */
  readonly roomy: boolean;
  /** Whether this is a map, which can be fitted to the space. */
  readonly map: boolean;
  readonly onLevel: (level: ZoomLevel) => void;
  readonly onWhole: () => void;
  readonly onShowAll: (all: boolean) => void;
  readonly onPanel: (panel: OpenPanel) => void;
  readonly onField: (field: string) => void;
  readonly onFilters: (filters: readonly ViewFilterTerm[]) => void;
  readonly onGroupBy: (field: string | null) => void;
  readonly onSearch: (search: string) => void;
}

/** More options than this get a search field. */
const FEW_OPTIONS = 8;
/** The most options to list at once. Searching reaches the rest. */
const MOST_OPTIONS = 24;

/** The levels as one row of choices. {@link markLevel} keeps the chosen one current. */
export function drawLevels(input: ToolsInput, level: ZoomLevel | null): HTMLElement {
  const labels = levelLabels(input.scene.groupBy);
  const options = input.levels.map((value) => ({ value, label: labels[value] }));
  const choose = (value: string): void => {
    const chosen = input.levels.find((candidate) => candidate === value);
    if (chosen !== undefined) input.onLevel(chosen);
  };
  return input.host.tabs(options, level, choose, 'Zoom to', true);
}

/** Mark the level the camera has come to, without drawing the controls again. */
export function markLevel(
  levels: HTMLElement,
  order: readonly ZoomLevel[],
  level: ZoomLevel | null,
) {
  [...levels.children].forEach((tab, index) => {
    tab.setAttribute('aria-pressed', String(order[index] === level));
  });
}

function toggle(input: ToolsInput, panel: 'filter' | 'group', text: string): HTMLElement {
  const open = input.panel === panel;
  const node = input.host.button(text, () => {
    input.onPanel(open ? null : panel);
  });
  node.setAttribute('aria-expanded', String(open));
  return node;
}

/** The row of controls. */
export function drawTools(input: ToolsInput, levels: HTMLElement): HTMLElement {
  const { host, view } = input;
  const row = host.el('div', 'wg-tools');
  if (input.levels.length > 1) row.append(levels);
  if (input.map) row.append(host.iconOnly('center', 'Show everything', input.onWhole));
  if (input.roomy) {
    row.append(toggle(input, 'filter', 'Filter'), toggle(input, 'group', 'Group by'));
  }
  const all = host.button('Show completed', () => {
    input.onShowAll(!input.showsAll);
  });
  all.classList.add('wg-toggle');
  all.setAttribute('aria-pressed', String(input.showsAll));
  row.append(all);
  if (input.roomy) row.append(host.search('Search this graph', view.search, input.onSearch));
  return row;
}

/** What the colour of a Task means while it is too small to have words. */
export function drawLegend(host: CardHost): HTMLElement {
  const legend = host.el('div', 'wg-legend');
  for (const [label, swatch] of [
    ['Not blocked', 'wg-swatch wg-open'],
    ['Blocked', 'wg-swatch'],
  ] as const) {
    const entry = host.el('span');
    entry.append(host.el('i', swatch), label);
    legend.append(entry);
  }
  return legend;
}

/** The filters that are on, each with a way to remove it. */
export function drawFilters(input: ToolsInput): HTMLElement | null {
  const { host, view, scene } = input;
  const chips = view.filters.flatMap((term) => {
    const field = scene.catalog.find((item) => item.key === term.field);
    if (field === undefined) return [];
    return host.filterChip('', filterText(field, term), () => {
      input.onFilters(view.filters.filter((item) => item !== term));
    });
  });
  if (chips.length === 0) return null;
  const row = host.el('div', 'wg-filters');
  row.append(...chips);
  return row;
}

/** Fields with something to choose, without the one that the whole graph is about. */
const choosable = ({ scene, aboutKind }: ToolsInput) =>
  scene.catalog.filter((field) => field.key !== aboutKind && optionsFor(field).length > 1);

/** The options of one field, narrowed by a search when there are many. */
function drawOptions(input: ToolsInput, field: WorkGraphField): readonly HTMLElement[] {
  const { host, view } = input;
  const options = optionsFor(field);
  const list = host.el('div', 'wg-options');
  const fill = (search: string): void => {
    const wanted = search.trim().toLowerCase();
    const found = options.filter((option) => option.label.toLowerCase().includes(wanted));
    list.replaceChildren(
      ...found.slice(0, MOST_OPTIONS).map(({ value, label }) => {
        const node = host.button('', () => {
          input.onFilters(toggleFilter(view.filters, field.key, value));
        });
        node.append(host.el('span', '', label));
        node.setAttribute('aria-pressed', String(filterHas(view.filters, field.key, value)));
        return node;
      }),
    );
    if (found.length === 0) list.append(host.el('span', 'empty', 'Nothing found'));
  };
  fill('');
  if (options.length <= FEW_OPTIONS) return [list];
  return [host.search(`Search ${field.label.toLowerCase()}`, '', fill), list];
}

/** The choices for filtering or grouping, or null while both are closed. */
export function drawPanel(input: ToolsInput): HTMLElement | null {
  const { host, scene, panel } = input;
  if (panel === null || !input.roomy) return null;
  const node = host.el('div', 'wg-panel');
  if (panel === 'group') {
    const options = [
      { value: '', label: 'Nothing' },
      ...choosable(input)
        .filter((field) => field.groupable === true)
        .map((field) => ({ value: field.key, label: field.label })),
    ];
    const choose = (value: string): void => {
      input.onGroupBy(value === '' ? null : value);
    };
    node.append(host.tabs(options, scene.groupBy?.key ?? '', choose, 'Group by'));
    return node;
  }
  const fields = choosable(input);
  const field = fields.find((item) => item.key === input.field) ?? fields[0];
  if (field === undefined) return null;
  const tabs = fields.map((item) => ({ value: item.key, label: item.label }));
  node.append(host.tabs(tabs, field.key, input.onField, 'Filter by'), ...drawOptions(input, field));
  return node;
}
