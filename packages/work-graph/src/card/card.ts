/** The work graph as a card in an assistant's conversation. */
import { layoutWorkGraph, type WorkGraphMap } from '@docket/work/work-graph-map';

import { homeCamera, levelsOf, type Viewport, type ZoomLevel } from '../camera';
import type { WorkGraphCardData } from '../card-data';
import { type ColumnLevel, columnLevels, columnSections } from '../column';
import type { WorkGraphModel } from '../model';
import { measureTitlesIn } from '../text';
import { drawAnswer } from './answer-view';
import { drawColumn } from './column-view';
import { drawDetails } from './details';
import { drawHeader, drawNothing } from './frame';
import type { CardHost, ToolResult } from './host';
import { offerRest } from './offer-rest';
import { CHROME_HEIGHT, coveredEdges, INSETS, placeParts, wholeRows } from './layout';
import { MapView } from './map-view';
import {
  cardDataIn,
  type CardScene,
  cardScene,
  contextFor,
  type CardView,
  firstRows,
  levelBelow,
  type RequestChanges,
  requestFor,
} from './state';
import {
  drawFilters,
  drawLegend,
  drawLevels,
  drawPanel,
  drawTools,
  markLevel,
  type OpenPanel,
  type ToolsInput,
} from './tools';

const TOOL = 'view_work_graph';

/** Narrower than this, the graph is a list. */
const LIST_BELOW = 600;

/** How many rows a list shows in a conversation. */
const INLINE_ROWS = 8;

/** A list with this many Tasks or fewer opens on them. */
const FEW_TASKS = 30;

/** The map's height in a conversation, and the least it can be used at. */
const INLINE_HEIGHT = { least: 200, most: 520 } as const;

/** What another graph can be about. */
export interface CardScope {
  readonly kind: string;
  readonly id: string;
}

/** A graph another card asks for. */
export interface OpenRequest {
  readonly orgId?: string | undefined;
  readonly scope: CardScope;
  readonly filters?: readonly unknown[];
  readonly onBack: () => void;
}

/** One graph on a page. It draws nothing until it is given work or told to open some. */
export class WorkGraphCard {
  private readonly root: HTMLElement;
  private readonly map: MapView;
  private place: Place | null = null;
  private scene: CardScene | null = null;
  private layout: {
    readonly key: string;
    readonly model: WorkGraphModel;
    readonly map: WorkGraphMap;
  } | null = null;
  private readonly history: Place[] = [];
  private onBack: (() => void) | null = null;
  private panel: OpenPanel = null;
  private field: string | null = null;
  private listLevel: ColumnLevel = 'containers';
  private inside: readonly string[] = [];
  private everyRow = false;
  private fresh = true;
  private asked = 0;
  private size = '';
  private levels: HTMLElement | null = null;

  constructor(private readonly host: CardHost) {
    this.root = host.el('div', 'wg');
    this.map = new MapView(host, {
      onSelect: (id) => {
        this.select(id);
      },
      onLevel: () => {
        this.levelChanged();
      },
    });
  }

  /** Whether the graph is what the page shows. */
  get active(): boolean {
    return this.place !== null;
  }

  /** Show a tool's result. Returns false when the graph is not in it. */
  show(result: ToolResult): boolean {
    const data = cardDataIn(result);
    if (data === null) return false;
    this.accept(data);
    return true;
  }

  /** Ask for a graph from another card, which `onBack` returns to. */
  async open({ orgId, scope, filters = [], onBack }: OpenRequest): Promise<void> {
    const args = { ...(orgId === undefined ? {} : { orgId }), scope, filters };
    const data = await this.fetch(args);
    if (data === null) return;
    this.onBack = onBack;
    this.history.length = 0;
    this.accept(data);
  }

  /**
   * Show the result this page was opened for. An assistant that dropped the graph from it is asked
   * for it once more, and if it is still missing the short answer is shown instead.
   */
  async start(result: ToolResult, args: unknown): Promise<void> {
    if (this.show(result)) return;
    drawAnswer(this.host, result);
    const data = await this.request(args).catch(() => null);
    if (data !== null) this.accept(data);
  }

  /** Draw again for a new size or display mode. Returns whether the graph is what the page shows. */
  mode(): boolean {
    const { fullscreen } = this.host;
    const size = `${String(document.body.clientWidth)}:${fullscreen ? String(window.innerHeight) : ''}`;
    // A card in a conversation grows with what is in it, and that must not draw it again.
    if (this.active && size !== this.size) {
      this.size = size;
      // Another size shows another part of the work, so start from the whole of it again.
      this.fresh = true;
      this.draw();
    }
    return this.active;
  }

  /** Draw everything. */
  draw(): void {
    const { place } = this;
    if (place === null) return;
    this.scene ??= this.sceneOf(place);
    const canvas = this.host.canvas();
    canvas.append(this.root);
    measureTitlesIn(getComputedStyle(this.root).fontFamily);
    this.drawParts(place, this.scene);
  }

  private accept(data: WorkGraphCardData): void {
    const { groupBy, filters, search, selectedId } = data;
    this.goTo({ data, view: { groupBy, filters, search }, selectedId });
    if (data.level === null || this.isList()) return;
    this.map.startAt(data.level);
  }

  private goTo(place: Place): void {
    this.place = place;
    this.scene = this.sceneOf(place);
    this.fresh = true;
    this.inside = [];
    this.everyRow = false;
    const { model } = this.scene;
    const [first = 'tasks'] = columnLevels(model);
    this.listLevel = model.tasks.size > 0 && model.tasks.size <= FEW_TASKS ? 'tasks' : first;
    if (place.data.level !== null) {
      const { level } = place.data;
      this.listLevel = columnLevels(model).find((item) => item === level) ?? 'tasks';
    }
    this.draw();
    this.tellAssistant();
  }

  private sceneOf({ data, view }: Place): CardScene {
    return cardScene(data, view, this.host.hostContext.locale);
  }

  private width(): number {
    return this.root.clientWidth || document.body.clientWidth;
  }

  private isList(): boolean {
    return this.width() < LIST_BELOW;
  }

  private drawParts(place: Place, scene: CardScene): void {
    const { host, root } = this;
    const list = this.isList();
    const body = host.el('div', 'wg-body');
    const stage = host.el('div', 'wg-stage');
    body.append(stage);
    const chosen = place.selectedId;
    const details =
      chosen === null
        ? null
        : drawDetails(
            {
              host,
              data: place.data,
              scene,
              onSelect: (id) => {
                this.select(id);
              },
              onOpen: (scope) => void this.enter({ scope }),
            },
            chosen,
          );
    const leaves = this.onBack !== null || this.history.length > 0;
    const back = (): void => {
      this.back();
    };
    // In a list, details take the list's place, so they are never below what fits on a phone. The
    // graph's heading goes with the list, so what was picked is what leads.
    if (list && details !== null) {
      stage.append(details);
      root.replaceChildren(body);
      return;
    }
    const parts = [drawHeader(host, place.data, leaves ? back : null)];
    const input = this.toolsInput(place, scene, list);
    this.levels = drawLevels(input, list ? this.shownLevel(scene.model) : this.map.level);
    parts.push(drawTools(input, this.levels));
    for (const part of [drawFilters(input), drawPanel(input)]) if (part !== null) parts.push(part);
    if (details !== null) body.append(details);
    placeParts(host, root, { parts, body, full: host.fullscreen && !list });
    this.drawWork(stage, place, scene);
  }

  /** The graph itself, or why there is none. */
  private drawWork(stage: HTMLElement, place: Place, scene: CardScene): void {
    const { host } = this;
    if (scene.model.map.containers.length === 0) {
      stage.append(
        drawNothing(host, place.data, {
          filtered: place.view.filters.length > 0 || place.view.search !== '',
          onClear: () => {
            this.change({ ...place.view, filters: [], search: '' });
          },
          onShowAll: () => void this.ask({ show: 'all' }),
        }),
      );
    } else if (this.isList()) stage.append(this.list(scene));
    else this.drawMap(stage, place, scene);
  }

  private toolsInput(place: Place, scene: CardScene, list: boolean): ToolsInput {
    const { host } = this;
    const { data, view } = place;
    const map = !list && scene.model.map.containers.length > 0;
    const levels = list
      ? columnLevels(scene.model)
      : map
        ? levelsOf(this.layoutOf(scene.model), this.viewport(scene.model))
        : [];
    return {
      host,
      scene,
      view,
      aboutKind: data.about?.kind ?? null,
      showsAll: data.show === 'all',
      // Without Tasks here there is nothing to zoom in on.
      levels:
        data.holds === 'projects'
          ? levels.filter((level) => level === 'groups' || level === 'containers')
          : levels,
      panel: this.panel,
      field: this.field,
      roomy: host.fullscreen || !host.canDisplay('fullscreen'),
      map,
      onLevel: (level) => {
        this.chooseLevel(level, list);
      },
      onWhole: () => {
        this.map.whole();
      },
      onShowAll: (all) => void this.ask({ show: all ? 'all' : 'remaining' }),
      onPanel: (panel) => {
        this.panel = panel;
        this.draw();
      },
      onField: (field) => {
        this.field = field;
        this.draw();
      },
      onFilters: (filters) => {
        this.change({ ...view, filters });
      },
      onGroupBy: (groupBy) => {
        this.change({ ...view, groupBy });
      },
      onSearch: (search) => {
        this.searchSoon({ ...view, search });
      },
    };
  }

  private chooseLevel(level: ZoomLevel, list: boolean): void {
    if (!list) {
      this.map.toLevel(level);
      return;
    }
    if (level === 'details') return;
    this.listLevel = level;
    this.inside = [];
    this.draw();
  }

  /** What the list shows, which is one level further in once a box is opened. */
  private shownLevel(model: WorkGraphModel): ColumnLevel {
    const box = this.inside.at(-1);
    return box === undefined ? this.listLevel : levelBelow(model, box);
  }

  /** The list, short in a conversation, or the inside of the box that was opened. */
  private list(scene: CardScene): HTMLElement {
    const { host } = this;
    const { model } = scene;
    const box = this.inside.at(-1);
    const all = columnSections(model, this.shownLevel(model));
    const sections = box === undefined ? all : all.filter((section) => section.boxId === box);
    const count = sections.reduce((sum, section) => sum + section.rows.length, 0);
    const short = !host.fullscreen && !this.everyRow && count > INLINE_ROWS + 2;
    const column = drawColumn(host, {
      model,
      sections: short ? firstRows(sections, INLINE_ROWS) : sections,
      book: scene.book,
      selectedId: this.place?.selectedId ?? null,
      width: this.width(),
      onEnter: (id) => {
        this.enterBox(id);
      },
      onSelect: (id) => {
        this.select(id);
      },
    });
    if (box !== undefined) column.prepend(this.leaveBox(model));
    if (short) {
      column.append(
        host.button(
          `Show all ${String(count)}`,
          () => {
            this.showEveryRow();
          },
          { tonal: true },
        ),
      );
    }
    return column;
  }

  private showEveryRow(): void {
    this.everyRow = true;
    if (this.host.canDisplay('fullscreen')) void this.host.requestDisplayMode('fullscreen');
    else this.draw();
  }

  private enterBox(id: string): void {
    const { place } = this;
    if (place?.data.holds === 'projects' && id.startsWith('project:')) {
      void this.enter({ scope: { kind: 'project', id: id.slice('project:'.length) } });
      return;
    }
    this.inside = [...this.inside, id];
    this.everyRow = false;
    this.draw();
  }

  /** The way out of an opened box, named after what it returns to. */
  private leaveBox(model: WorkGraphModel): HTMLElement {
    const { host } = this;
    const outer = this.inside.at(-2);
    const back = host.iconOnly('chevron', 'Back', () => {
      this.inside = this.inside.slice(0, -1);
      this.draw();
    });
    back.classList.add('wg-back');
    const row = host.el('div', 'wg-back-row');
    const title = outer === undefined ? undefined : model.boxes.get(outer)?.title;
    row.append(back, host.el('span', 'wg-line', title ?? 'Everything'));
    return row;
  }

  /** The layout, kept while the work and the width stay the same, so selecting moves nothing. */
  private layoutOf(model: WorkGraphModel): WorkGraphMap {
    const step = 200;
    const inner = this.width() - INSETS.left - INSETS.right;
    const width = Math.max(step, Math.round(inner / step) * step);
    // On a full screen the graph is shaped for the height left under the tools, not the whole window.
    const height = this.host.fullscreen
      ? Math.max(step, Math.round((window.innerHeight - CHROME_HEIGHT) / 50) * 50)
      : INLINE_HEIGHT.most;
    const key = `${String(width)}x${String(height)}`;
    if (this.layout?.model !== model || this.layout.key !== key) {
      this.layout = { key, model, map: layoutWorkGraph({ ...model.map, view: { width, height } }) };
    }
    return this.layout.map;
  }

  /** The space for the map: a whole full screen, or just enough of a conversation. */
  private viewport(model: WorkGraphModel, width = this.width()): Viewport {
    if (this.host.fullscreen) {
      const height = Math.max(320, window.innerHeight);
      return { width, height, insets: coveredEdges(this.root, this.place?.selectedId != null) };
    }
    const most = this.mostHeight();
    const map = this.layoutOf(model);
    const inline = { width, insets: INSETS, rowsOnly: this.host.canDisplay('fullscreen') };
    const fitted = homeCamera(map, { ...inline, height: most });
    const needed = Math.ceil(map.height * fitted.zoom) + INSETS.top + INSETS.bottom;
    const rows = needed > most && inline.rowsOnly ? wholeRows(map, fitted, most) : null;
    const tall = rows ?? Math.min(most, needed);
    return { ...inline, height: Math.max(INLINE_HEIGHT.least, tall) };
  }

  private mostHeight(): number {
    const limit = this.host.hostContext.containerDimensions?.maxHeight ?? Infinity;
    const others = this.place?.selectedId == null ? 160 : 340;
    return Math.max(INLINE_HEIGHT.least, Math.min(INLINE_HEIGHT.most, limit - others));
  }

  private drawMap(stage: HTMLElement, place: Place, scene: CardScene): void {
    stage.append(this.map.element);
    const view = this.viewport(scene.model, stage.clientWidth || this.width());
    this.map.show(
      {
        label: place.data.about?.title ?? place.data.workspace,
        model: scene.model,
        map: this.layoutOf(scene.model),
        book: scene.book,
        selectedId: place.selectedId,
        view,
      },
      this.fresh,
    );
    this.fresh = false;
    offerRest(this.host, stage, this.layoutOf(scene.model), view);
    this.levelChanged();
  }

  /** Keep the controls in step with the camera, without drawing them again. */
  private levelChanged(): void {
    const { scene, levels } = this;
    if (scene === null || levels === null || this.isList()) return;
    const order = [...levels.children].map((_, index) => index);
    if (order.length === 0) return;
    const known = levelsOf(this.layoutOf(scene.model), this.viewport(scene.model));
    markLevel(levels, known.slice(0, order.length), this.map.level);
    const row = levels.parentElement;
    const legend = row?.querySelector('.wg-legend') ?? null;
    if (this.map.showsBlocks && legend === null) row?.append(drawLegend(this.host));
    if (!this.map.showsBlocks) legend?.remove();
  }

  private select(id: string | null): void {
    if (this.place === null || this.place.selectedId === id) return;
    this.place = { ...this.place, selectedId: id };
    this.draw();
    if (id !== null) {
      if (!this.isList()) this.map.pick(id);
      if (document.activeElement === document.body) {
        this.root.querySelector<HTMLElement>('.wg-details-title')?.focus({ preventScroll: true });
      }
    }
    this.tellAssistant();
  }

  /** Apply a change here when the work for it is here, and otherwise ask for it. */
  private change(view: CardView): void {
    if (this.place === null) return;
    const { data } = this.place;
    const same = view.filters === this.place.view.filters && view.search === this.place.view.search;
    this.place = { ...this.place, view };
    if (!same && data.holds !== 'all') {
      void this.ask({});
      return;
    }
    this.scene = this.sceneOf(this.place);
    this.fresh = true;
    this.inside = [];
    this.draw();
    this.tellAssistant();
  }

  private searching = 0;

  /** Wait for a pause in typing, then keep the cursor where it was. */
  private searchSoon(view: CardView): void {
    window.clearTimeout(this.searching);
    this.searching = window.setTimeout(() => {
      const from = document.activeElement;
      const at = from instanceof HTMLInputElement ? from.selectionStart : null;
      this.change(view);
      const input = this.root.querySelector<HTMLInputElement>('.wg-tools input');
      input?.focus({ preventScroll: true });
      input?.setSelectionRange(at, at);
    }, 200);
  }

  /** Ask for the same graph with a change, and stay in the same place in the history. */
  private async ask(changes: RequestChanges): Promise<void> {
    const { place } = this;
    if (place === null) return;
    const data = await this.fetch(requestFor(place.data, place.view, changes));
    if (data === null) return;
    this.goTo({ data, view: { ...place.view }, selectedId: null });
  }

  /** Go into another graph, with a way back. */
  private async enter(changes: RequestChanges): Promise<void> {
    const { place } = this;
    if (place === null) return;
    const data = await this.fetch(requestFor(place.data, place.view, changes));
    if (data === null) return;
    this.history.push(place);
    this.accept(data);
  }

  private back(): void {
    const previous = this.history.pop();
    if (previous !== undefined) {
      this.goTo(previous);
      return;
    }
    this.asked += 1;
    this.map.rest();
    this.place = null;
    this.scene = null;
    const { onBack } = this;
    this.onBack = null;
    onBack?.();
  }

  /** Call the tool. A newer request makes an older answer useless, so that one is dropped. */
  private async fetch(args: unknown): Promise<WorkGraphCardData | null> {
    this.asked += 1;
    const mine = this.asked;
    this.root.setAttribute('aria-busy', 'true');
    this.host.notice('');
    try {
      const data = await this.request(args);
      return mine === this.asked ? data : null;
    } catch {
      if (mine === this.asked)
        this.host.notice('Couldn’t load that. Try again in a moment.', 'error');
      return null;
    } finally {
      if (mine === this.asked) this.root.removeAttribute('aria-busy');
    }
  }

  private async request(args: unknown): Promise<WorkGraphCardData> {
    const result = await this.host.call(TOOL, args);
    const data = result.isError === true ? null : cardDataIn(result);
    if (data === null) throw new Error('The graph was not in the result.');
    return data;
  }

  /** Let the assistant know what is on screen, so that "this" means something in a reply. */
  private tellAssistant(): void {
    const { place, scene } = this;
    if (place === null || scene === null) return;
    const structuredContent = contextFor(place.data, place.view, scene, place.selectedId);
    this.host.updateContext({ structuredContent }).catch(() => undefined);
  }
}

/** Everything to go back to. */
interface Place {
  readonly data: WorkGraphCardData;
  readonly view: CardView;
  readonly selectedId: string | null;
}
