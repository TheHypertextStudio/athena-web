'use client';

/**
 * The work graph page.
 *
 * @remarks
 * The scope, the filters, the grouping and the zoom level all live in the link, so a person or an
 * assistant can open exactly the graph they mean and share it.
 */
import { EmptyState, useOwnPageScroll } from '@docket/ui/components';
import { cn } from '@docket/ui/lib/utils';
import { Workflow } from '@docket/ui/icons';
import { Skeleton, Surface } from '@docket/ui/primitives';
import { layoutWorkGraph, type WorkGraphMap } from '@docket/work/work-graph-map';
import { type JSX, useCallback, useEffect, useMemo, useRef, useState } from 'react';

import { userErrorMessage } from '@/lib/problem';

import { type GraphCamera, useGraphCamera } from './use-graph-camera';
import { useDependencyWrites } from './use-work-graph';
import { useWorkGraphView, type WorkGraphViewState } from './use-work-graph-view';
import { levelLabels } from '@docket/work-graph/labels';
import { graphTitle, WorkGraphBar, WorkGraphZoom } from './work-graph-bar';
import { WorkGraphBoard } from './work-graph-board';
import {
  type Camera,
  cameraForLevel,
  cameraInto,
  cameraPicking,
  cameraShowing,
  detailAt,
  homeCamera,
  wholeCamera,
  levelAt,
  levelsOf,
  type Viewport,
  type ZoomLevel,
} from '@docket/work-graph/camera';
import { WorkGraphColumn } from './work-graph-column';
import { type ColumnLevel, columnLevels } from '@docket/work-graph/column';
import { WorkGraphInspector } from './work-graph-inspector';
import type { WorkGraphModel } from '@docket/work-graph/model';
import { PANEL_COVERS, WorkGraphPanel } from './work-graph-panel';

/** The room the floating controls take at each edge. */
const CONTROLS = { left: 24, right: 24, top: 64, bottom: 64 } as const;

/** Follow an element's size. */
function useSize(): [Viewport | null, (node: HTMLElement | null) => void] {
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [view, setView] = useState<Viewport | null>(null);
  useEffect(() => {
    if (node === null) return undefined;
    const observer = new ResizeObserver(() => {
      const { width, height } = node.getBoundingClientRect();
      if (width > 0 && height > 0) setView({ width, height, insets: CONTROLS });
    });
    observer.observe(node);
    return () => {
      observer.disconnect();
    };
  }, [node]);
  return [view, setNode];
}

/** Lay the graph out again when its work changes, and not on every pixel of a window resize. */
function useLayout(model: WorkGraphModel, view: Viewport): WorkGraphMap {
  const step = 100;
  const { insets } = view;
  // Shaped for the part of the canvas that the camera fits the graph into.
  const free = {
    width: view.width - insets.left - insets.right,
    height: view.height - insets.top - insets.bottom,
  };
  const width = Math.max(step, Math.round(free.width / step) * step);
  const height = Math.max(step, Math.round(free.height / step) * step);
  return useMemo(
    () => layoutWorkGraph({ ...model.map, view: { width, height } }),
    [height, model.map, width],
  );
}

/** What opening and linking the graph's view needs. */
interface OpeningInput {
  readonly map: WorkGraphMap;
  readonly view: Viewport;
  readonly state: WorkGraphViewState;
  readonly camera: GraphCamera;
}

/** How long the camera has to rest on a level before the link says so. */
const LINK_AFTER_MS = 400;

/** Whether two cameras show the same thing. */
function sameCamera(a: Camera, b: Camera): boolean {
  return a.x === b.x && a.y === b.y && a.zoom === b.zoom;
}

/**
 * Open on the level the link names, and otherwise on the whole graph or the start of a very large
 * one, whenever what is shown changes. Until the person moves, it opens again when the space for it
 * changes, such as when the calendar beside it closes. The link then follows the level the person
 * moves to.
 */
function useOpeningView({ map, view, state, camera }: OpeningInput): void {
  const opened = useRef<{ readonly viewKey: string; readonly at: Camera } | null>(null);
  const now = useRef(camera.camera);
  const { glide, jump } = camera;
  const { viewKey, zoom } = state;
  const { setSearchParam } = state.view;
  useEffect(() => {
    now.current = camera.camera;
  }, [camera.camera]);
  useEffect(() => {
    const before = opened.current;
    const shown = before?.viewKey === viewKey;
    if (shown && !sameCamera(now.current, before.at)) return;
    const home = homeCamera(map, view);
    const linked = levelsOf(map, view).find((level) => level === zoom);
    const target =
      linked === undefined
        ? home
        : cameraForLevel({ map, level: linked, camera: home, view, selectedId: null });
    if (shown && sameCamera(target, before.at)) return;
    if (shown || before === null) jump(() => target);
    else glide(target);
    opened.current = { viewKey, at: target };
  }, [glide, jump, map, view, viewKey, zoom]);
  const level = levelAt(map, camera.camera.zoom);
  const homeLevel = levelAt(map, homeCamera(map, view).zoom);
  useEffect(() => {
    const timer = setTimeout(() => {
      setSearchParam('zoom', level === homeLevel ? null : level);
    }, LINK_AFTER_MS);
    return () => {
      clearTimeout(timer);
    };
  }, [homeLevel, level, setSearchParam]);
}

/** Props for {@link NothingToShow}. */
interface NothingToShowProps {
  readonly state: WorkGraphViewState;
}

/** Said when the graph has no work in it, with the way out when a filter is the reason. */
function NothingToShow({ state }: NothingToShowProps): JSX.Element {
  const filtered = state.view.state.filters.length > 0 || state.search !== '';
  return (
    <div className="absolute inset-0 flex items-center justify-center p-4">
      <EmptyState
        icon={Workflow}
        title={filtered ? 'No work matches these filters' : 'No open work here'}
        {...(filtered
          ? {
              cta: {
                label: 'Clear filters',
                onClick: () => {
                  state.setSearch('');
                  state.view.setFilters([]);
                },
              },
            }
          : {})}
      />
    </div>
  );
}

/** What bringing a selection into view needs. */
interface PickInput {
  readonly map: WorkGraphMap;
  /** The space the detail panel leaves. */
  readonly free: Viewport;
  readonly camera: GraphCamera;
  readonly selectedId: string | null;
}

/** What was last picked. A new object every time, so that the same item can be picked again. */
interface Pick {
  readonly id: string | null;
  readonly again: boolean;
  /** Move to it at the zoom in use, for one named at the edge. */
  readonly jump?: boolean;
}

/** Select an item and bring it close enough to read. Picking a Task again goes all the way in. */
function usePick(
  setSelectedId: (id: string | null) => void,
  input: PickInput,
): (id: string | null, jump?: boolean) => void {
  const [pick, setPick] = useState<Pick | null>(null);
  const latest = useRef(input);
  useEffect(() => {
    latest.current = input;
  });
  // Runs once for each pick, and after the panel has taken its space. A resize or new data must not
  // move the graph again.
  useEffect(() => {
    const { map, free, camera } = latest.current;
    const item = pick === null ? undefined : map.items.get(pick.id ?? '');
    if (pick === null || item === undefined) return;
    if (pick.jump) camera.glide(cameraShowing(item, camera.camera, free));
    else if (pick.again && item.level === 'task') camera.glide(cameraInto(item, free));
    else camera.glide(cameraPicking(map, item, camera.camera, free));
  }, [pick]);
  return useCallback(
    (id, jump = false) => {
      setPick({ id, again: id === latest.current.selectedId, jump });
      setSelectedId(id);
    },
    [setSelectedId],
  );
}

/** Props for {@link GraphStage} and {@link GraphColumn}. */
interface GraphStageProps {
  readonly orgId: string;
  readonly state: WorkGraphViewState;
  readonly model: WorkGraphModel;
  readonly view: Viewport;
}

/** Props for {@link Details}. */
interface DetailsProps extends Omit<GraphStageProps, 'view'> {
  readonly selectedId: string | null;
  readonly onSelect: (id: string | null) => void;
  readonly bottom?: boolean;
}

/** The panel for the selection, and the writes it can make. */
function Details({
  orgId,
  state,
  model,
  selectedId,
  onSelect,
  bottom = false,
}: DetailsProps): JSX.Element {
  const writes = useDependencyWrites(orgId, state.closed);
  const close = (): void => {
    onSelect(null);
  };
  const focus = (taskId: string): void => {
    state.view.pushSearchParam('rootTaskId', taskId);
  };
  return (
    <WorkGraphPanel label="Details" onClose={close} bottom={bottom}>
      {selectedId === null || state.graph === undefined ? null : (
        <WorkGraphInspector
          orgId={orgId}
          graph={state.graph}
          model={model}
          selectedId={selectedId}
          lookups={state.lookups}
          canEdit={state.people.canEdit}
          sheet={bottom}
          writes={writes}
          onSelect={onSelect}
          onFocus={state.focusTaskId === selectedId ? null : focus}
          onClose={close}
        />
      )}
    </WorkGraphPanel>
  );
}

/** Whether Tasks are plain blocks, which need their colours explained. */
function showsBlocks(map: WorkGraphMap, zoom: number): boolean {
  const { blocks, tasks } = detailAt(map, zoom);
  return blocks > 0.5 && tasks < 0.5;
}

/** The graph with its zoom control and detail panel. */
function GraphStage({ orgId, state, model, view }: GraphStageProps): JSX.Element {
  const map = useLayout(model, view);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const selected = selectedId !== null && map.items.has(selectedId) ? selectedId : null;
  const covered = selected === null ? 0 : PANEL_COVERS;
  const free = useMemo(
    () => ({ ...view, insets: { ...view.insets, right: view.insets.right + covered } }),
    [covered, view],
  );
  const camera = useGraphCamera(view);
  const { glide } = camera;
  useOpeningView({ map, view, state, camera });
  const select = usePick(setSelectedId, { map, free, camera, selectedId: selected });
  const showLevel = (level: ZoomLevel): void => {
    glide(cameraForLevel({ map, level, camera: camera.camera, view: free, selectedId: selected }));
  };
  return (
    <>
      <WorkGraphBoard
        label={graphTitle(state)}
        model={model}
        map={map}
        camera={camera}
        view={free}
        selectedId={selected}
        lookups={state.lookups}
        onSelect={select}
        onJump={(id) => {
          select(id, true);
        }}
      />
      <div className="pointer-events-none absolute bottom-2 left-2 z-(--z-canvas-chrome)">
        <WorkGraphZoom
          levels={levelsOf(map, view)}
          level={levelAt(map, camera.camera.zoom)}
          labels={levelLabels(state.groupBy)}
          legend={showsBlocks(map, camera.camera.zoom)}
          onLevel={showLevel}
          onFit={() => {
            glide(wholeCamera(map, free));
          }}
        />
      </div>
      <Details orgId={orgId} state={state} model={model} selectedId={selected} onSelect={select} />
    </>
  );
}

/** A graph with this many Tasks or fewer opens on them. */
const FEW_TASKS = 30;

/** The graph on a narrow screen. Zooming in on a row opens the next level at that row. */
function GraphColumn({ orgId, state, model, view }: GraphStageProps): JSX.Element {
  const levels = columnLevels(model);
  const opening =
    levels.find((level) => level === state.zoom) ??
    (model.tasks.size <= FEW_TASKS ? 'tasks' : (levels[0] ?? 'tasks'));
  const [zoom, setZoom] = useState<ColumnZoom>({
    key: state.viewKey,
    level: opening,
    target: null,
  });
  const now = zoom.key === state.viewKey ? zoom : { level: opening, target: null };
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const known = selectedId !== null && (model.tasks.has(selectedId) || model.boxes.has(selectedId));
  const show = (level: ColumnLevel, target: string | null): void => {
    setZoom({ key: state.viewKey, level, target });
    state.view.setSearchParam('zoom', level);
  };
  return (
    <>
      <WorkGraphColumn
        label={graphTitle(state)}
        model={model}
        level={now.level}
        width={view.width}
        lookups={state.lookups}
        selectedId={selectedId}
        target={now.target}
        onEnter={(boxId) => {
          show(levels[levels.indexOf(now.level) + 1] ?? 'tasks', boxId);
        }}
        onSelect={setSelectedId}
      />
      <div className="pointer-events-none absolute inset-x-0 bottom-2 z-(--z-canvas-chrome) flex justify-center">
        <WorkGraphZoom
          levels={levels}
          level={now.level}
          labels={levelLabels(state.groupBy)}
          onLevel={(level) => {
            if (level !== 'details') show(level, null);
          }}
        />
      </div>
      <Details
        bottom
        orgId={orgId}
        state={state}
        model={model}
        selectedId={known ? selectedId : null}
        onSelect={setSelectedId}
      />
    </>
  );
}

/** Where a person has zoomed to on a narrow screen, for one view of the work. */
interface ColumnZoom {
  readonly key: string;
  readonly level: ColumnLevel;
  readonly target: string | null;
}

/** Narrower than this, the graph is a column. */
const COLUMN_BELOW = 600;

/** Props for {@link WorkGraphPage}. */
export interface WorkGraphPageProps {
  readonly orgId: string;
}

/** The page: one bar over a graph that fills the rest of the window. */
export default function WorkGraphPage({ orgId }: WorkGraphPageProps): JSX.Element {
  useOwnPageScroll();
  const state = useWorkGraphView(orgId);
  const [view, measure] = useSize();
  const { query, model } = state;
  const narrow = view !== null && view.width < COLUMN_BELOW;
  const Stage = narrow ? GraphColumn : GraphStage;
  return (
    <Surface tone="page" shape="none" className="relative h-full min-h-0 w-full overflow-hidden">
      <div ref={measure} className="absolute inset-0">
        {model !== null && view !== null ? (
          <Stage orgId={orgId} state={state} model={model} view={view} />
        ) : null}
        {model?.map.containers.length === 0 ? <NothingToShow state={state} /> : null}
        {query.isPending ? <Skeleton className="absolute inset-4 top-16 rounded-lg" /> : null}
        {query.isError && model === null ? (
          <div className="flex h-full items-center justify-center p-4">
            <EmptyState
              icon={Workflow}
              title="Couldn’t load the graph"
              body={userErrorMessage(query.error, 'Try again in a moment.')}
            />
          </div>
        ) : null}
      </div>
      <div
        className={cn(
          'absolute z-(--z-canvas-chrome)',
          narrow ? 'inset-x-0 top-0' : 'pointer-events-none inset-x-2 top-2',
        )}
      >
        <WorkGraphBar orgId={orgId} state={state} narrow={narrow} />
      </div>
    </Surface>
  );
}
