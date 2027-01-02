/** The map in a card: a canvas with words on top, and a camera that people move. */
import type { GraphPoint } from '@docket/work/work-graph-arrange';
import type { MapItem, WorkGraphMap } from '@docket/work/work-graph-map';

import {
  type Camera,
  cameraBetween,
  cameraForLevel,
  cameraInto,
  cameraPicking,
  cameraShowing,
  detailAt,
  homeCamera,
  itemAt,
  levelAt,
  type Viewport,
  wholeCamera,
  type ZoomLevel,
} from '../camera';
import type { FactBook } from '../facts';
import { GestureTracker, keyMove, type MoveCamera, wheelCamera, zooms } from '../gestures';
import { highlightFor } from '../highlight';
import type { ScreenRect } from '../lines';
import { animateFor, easeCamera, easeSlide, GLIDE_MS, placeBetween, SLIDE_MS } from '../motion';
import type { WorkGraphModel } from '../model';
import { type GraphColors, paintWorkGraph } from '../paint';
import type { CardHost } from './host';
import { LabelLayer, STUB } from './map-labels';
import { readCardColors } from './style';

/** What the map draws. */
export interface MapScene {
  readonly label: string;
  readonly model: WorkGraphModel;
  readonly map: WorkGraphMap;
  readonly book: FactBook;
  readonly selectedId: string | null;
  readonly view: Viewport;
}

/** What the map tells the card. */
export interface MapEvents {
  readonly onSelect: (id: string | null) => void;
  /** The camera came to show another level. */
  readonly onLevel: () => void;
}

const reducedMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches;

/** Draws one map and answers to touch, pointer, wheel and keyboard. */
export class MapView {
  readonly element: HTMLElement;
  private readonly canvas = document.createElement('canvas');
  private readonly labels: LabelLayer;
  private readonly tracker = new GestureTracker();
  private scene: MapScene | null = null;
  private camera: Camera = { x: 0, y: 0, zoom: 1 };
  private colors: GraphColors | null = null;
  private place: (item: MapItem) => ScreenRect = (item) => item;
  /** Where the camera is going, or where it is when it rests. */
  private goal: Camera = this.camera;
  /** True until a person moves the camera, so the whole view is kept when the space changes. */
  private atHome = true;
  private moving = false;
  private stopGlide: (() => void) | null = null;
  private stopSlide: (() => void) | null = null;
  private waiting = 0;
  private shownLevel: ZoomLevel | null = null;
  /** What was last tapped. The graph may already be moving when a second tap lands. */
  private tapped: string | null = null;

  constructor(
    private readonly host: CardHost,
    private readonly events: MapEvents,
  ) {
    this.element = host.el('section', 'wg-map');
    this.canvas.setAttribute('aria-hidden', 'true');
    this.labels = new LabelLayer(host, (id) => {
      this.choose(id);
    });
    this.element.append(this.canvas, this.labels.element);
    this.listen();
  }

  /** The level the camera shows. */
  get level(): ZoomLevel | null {
    return this.scene === null ? null : levelAt(this.scene.map, this.camera.zoom);
  }

  /** Whether Tasks are plain blocks, which need their colours explained. */
  get showsBlocks(): boolean {
    if (this.scene === null) return false;
    const { blocks, tasks } = detailAt(this.scene.map, this.camera.zoom);
    return blocks > 0.5 && tasks < 0.5;
  }

  /**
   * Show a scene. Items slide to their new places when the layout changed.
   *
   * @param open - Go back to the opening view, because this is different work.
   */
  show(scene: MapScene, open: boolean): void {
    const before = this.scene;
    this.scene = scene;
    this.element.setAttribute('aria-label', scene.label);
    this.colors = null;
    if (before !== null && before.map !== scene.map) this.slideFrom(before.map);
    const { width, height } = scene.view;
    this.element.style.height = `${String(height)}px`;
    const home = homeCamera(scene.map, scene.view);
    const resized = before?.view.width !== width || before.view.height !== height;
    if (open) this.atHome = true;
    if (before === null) this.jumpTo(home);
    else if (open) this.glideTo(home);
    else if (resized && this.atHome) this.jumpTo(home);
    else if (resized) {
      const { x, y, zoom } = this.goal;
      const across = (width - before.view.width) / 2;
      const down = (height - before.view.height) / 2;
      this.jumpTo({ zoom, x: x + across, y: y + down });
    }
    this.paintSoon();
  }

  toLevel(level: ZoomLevel): void {
    if (this.scene === null) return;
    this.atHome = false;
    const { map, view, selectedId } = this.scene;
    this.glideTo(cameraForLevel({ map, view, selectedId, level, camera: this.camera }));
  }

  /** Go to a level at once, for a graph that was asked for at that level. */
  startAt(level: ZoomLevel): void {
    if (this.scene === null) return;
    this.atHome = false;
    const { map, view, selectedId } = this.scene;
    this.jumpTo(cameraForLevel({ map, view, selectedId, level, camera: this.camera }));
  }

  /** Show all of the graph. */
  whole(): void {
    if (this.scene === null) return;
    this.atHome = false;
    this.glideTo(wholeCamera(this.scene.map, this.scene.view));
  }

  /** Bring an item that was picked close enough to read. */
  pick(id: string): void {
    const item = this.scene?.map.items.get(id);
    if (this.scene === null || item === undefined) return;
    this.atHome = false;
    this.glideTo(cameraPicking(this.scene.map, item, this.camera, this.scene.view));
  }

  /** Select the Task a name at the edge stands for, and move to it. */
  private goTo(id: string): void {
    const item = this.scene?.map.items.get(id);
    if (this.scene === null || item === undefined) return;
    this.events.onSelect(id);
    this.atHome = false;
    this.glideTo(cameraShowing(item, this.camera, this.scene.view));
  }

  /** Stop everything that is still moving. */
  rest(): void {
    this.stopGlide?.();
    this.stopSlide?.();
  }

  /** Select an item, or go all the way into a Task that is selected already. */
  private choose(id: string | null): void {
    if (this.scene === null) return;
    if (id?.startsWith(STUB) === true) {
      this.goTo(id.slice(STUB.length));
      return;
    }
    const { map, selectedId } = this.scene;
    const item = id !== null && id === selectedId ? map.items.get(id) : undefined;
    if (item === undefined) this.events.onSelect(id);
    else if (item.level === 'task') {
      this.atHome = false;
      this.glideTo(cameraInto(item, this.scene.view));
    } else this.pick(item.id);
  }

  private listen(): void {
    const { element, tracker } = this;
    const taps = {
      onTap: (at: GraphPoint) => {
        this.tapped = this.itemAt(at)?.id ?? null;
        this.choose(this.tapped);
      },
      onDoubleTap: () => {
        this.choose(this.tapped);
      },
    };
    const target = (event: PointerEvent) => ({
      pointerId: event.pointerId,
      button: event.button,
      clientX: event.clientX,
      clientY: event.clientY,
      currentTarget: element,
    });
    element.addEventListener('pointerdown', (event) => {
      tracker.down(target(event));
    });
    element.addEventListener('pointermove', (event) => {
      tracker.move(target(event), this.jump);
    });
    element.addEventListener('pointerup', (event) => {
      tracker.up(target(event), taps);
    });
    element.addEventListener('pointercancel', (event) => {
      tracker.cancel(event);
    });
    element.addEventListener('wheel', (event) => {
      // In a conversation, scrolling past the card must keep scrolling the conversation.
      if (!this.host.fullscreen && !zooms(event)) return;
      event.preventDefault();
      this.jump((camera) => wheelCamera(camera, event, element));
    });
    element.addEventListener('keydown', (event) => {
      this.press(event);
    });
  }

  private press(event: KeyboardEvent): void {
    if (this.scene === null) return;
    const move = keyMove(event, this.scene.view);
    if (move !== null) this.jump(move);
    else if (event.key === 'Escape') this.events.onSelect(null);
    else return;
    event.preventDefault();
  }

  private itemAt(at: GraphPoint): MapItem | null {
    return this.scene === null ? null : itemAt(this.scene.map, this.camera, at);
  }

  private readonly jump: MoveCamera = (next) => {
    this.atHome = false;
    this.jumpTo(next(this.camera));
  };

  private jumpTo(camera: Camera): void {
    this.goal = camera;
    this.stopGlide?.();
    this.move(camera);
  }

  private glideTo(to: Camera): void {
    this.goal = to;
    this.stopGlide?.();
    const size = this.scene?.view;
    if (size === undefined || reducedMotion()) {
      this.move(to);
      return;
    }
    const from = this.camera;
    this.stopGlide = animateFor(GLIDE_MS, (progress) => {
      this.move(cameraBetween(from, to, easeCamera(progress), size));
    });
  }

  private move(camera: Camera): void {
    this.camera = camera;
    this.paintSoon();
    if (this.level === this.shownLevel) return;
    this.shownLevel = this.level;
    this.events.onLevel();
  }

  private slideFrom(before: WorkGraphMap): void {
    this.stopSlide?.();
    if (reducedMotion()) return;
    this.moving = true;
    this.stopSlide = animateFor(SLIDE_MS, (progress) => {
      this.moving = progress < 1;
      const eased = easeSlide(progress);
      this.place = this.moving ? (item) => placeBetween(before.items, item, eased) : (item) => item;
      this.paintSoon();
    });
  }

  private paintSoon(): void {
    if (this.waiting !== 0) return;
    this.waiting = requestAnimationFrame(() => {
      this.waiting = 0;
      this.paint();
    });
  }

  private paint(): void {
    const { scene, camera } = this;
    if (scene === null || !this.element.isConnected) return;
    const { model, map, view, selectedId } = scene;
    const { width, height } = view;
    const { x, y, zoom } = camera;
    const highlight = highlightFor(model, map, selectedId);
    this.colors ??= readCardColors(this.element);
    const place = (item: MapItem): ScreenRect => {
      const rect = this.place(item);
      return {
        x: rect.x * zoom + x,
        y: rect.y * zoom + y,
        width: rect.width * zoom,
        height: rect.height * zoom,
      };
    };
    const { insets } = view;
    const whole = !this.host.fullscreen;
    const frame = { model, map, camera, highlight, selectedId, width, height, insets, whole };
    paintWorkGraph(this.canvas, { ...frame, place, moving: this.moving }, this.colors);
    const { book } = scene;
    const detail = detailAt(map, zoom);
    this.labels.draw({ ...frame, book, detail, place: this.place });
  }
}
