'use client';

/** The one bar over the graph: what it is about, how it is filtered and divided, and the zoom. */
import { AppBar, PickerList, type PickerOption } from '@docket/ui/components';
import { ChevronDown, ChevronLeft, FitScreen } from '@docket/ui/icons';
import {
  Button,
  DropdownMenuCheckboxItem,
  DropdownMenuItem,
  DropdownMenuSeparator,
  ExclusiveChoice,
  Popover,
  PopoverContent,
  PopoverTrigger,
  Surface,
} from '@docket/ui/primitives';
import type { WorkGraphOut } from '@docket/work/work-graph-contract';
import { type JSX, useMemo, useState } from 'react';

import { useOptionalAthenaPanel } from '@/components/athena/athena-panel-provider';
import CanvasSearchField from '@/components/canvas/canvas-search-field';
import Link from '@/components/docket-link';
import { FilterToolbar } from '@/components/views/filter-toolbar';

import type { WorkGraphViewState } from './use-work-graph-view';
import type { ZoomLevel } from '@docket/work-graph/camera';
import { paramsForScope, scopeName, scopeValue } from './work-graph-scope';

/** Props for {@link ScopePicker}. */
export interface ScopePickerProps {
  readonly graph: WorkGraphOut | undefined;
  readonly value: string;
  readonly name: string;
  readonly onPick: (scope: string) => void;
}

const WHOLE_WORKSPACE = 'workspace';

/** The graph's title, which opens a search for something else to look at. */
export function ScopePicker({ graph, value, name, onPick }: ScopePickerProps): JSX.Element {
  const [open, setOpen] = useState(false);
  const options = useMemo(() => scopeOptions(graph), [graph]);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button type="button" variant="ghost" size="sm" className="max-w-64 min-w-0">
          <span className="truncate">{name}</span>
          <ChevronDown aria-hidden="true" />
        </Button>
      </PopoverTrigger>
      <PopoverContent width="lg" align="start">
        <PickerList
          options={options}
          selected={value === '' ? WHOLE_WORKSPACE : value}
          onSelect={(next) => {
            setOpen(false);
            onPick(next === WHOLE_WORKSPACE ? '' : next);
          }}
          searchPlaceholder="Search initiatives, programs and projects"
          emptyText="Nothing found"
          ariaLabel="Show work for"
        />
      </PopoverContent>
    </Popover>
  );
}

/** Props for {@link WorkGraphBar}. */
export interface WorkGraphBarProps {
  readonly orgId: string;
  readonly state: WorkGraphViewState;
  /** True on a narrow screen, where the bar spans the window above the list. */
  readonly narrow?: boolean;
}

/** What the graph is called: its scope, or the Task it is about. */
export function graphTitle(state: WorkGraphViewState): string {
  if (state.focusTaskId !== null) {
    const task = state.graph?.tasks.find((item) => item.id === state.focusTaskId);
    if (task) return task.title;
  }
  return scopeName(state.graph, state.scope) ?? 'All work';
}

/** The bar's row: back, scope, search, filters and display. */
export function WorkGraphBar({ orgId, state, narrow = false }: WorkGraphBarProps): JSX.Element {
  const back = backTarget(orgId, state);
  const { view } = state;
  return (
    <AppBar
      presentation={narrow ? 'band' : 'floating'}
      aria-label="Work graph controls"
      navigation={
        <Button variant="ghost" size="sm" iconOnly asChild aria-label={back.label}>
          <Link href={back.href}>
            <ChevronLeft aria-hidden="true" />
          </Link>
        </Button>
      }
      title={
        <ScopePicker
          graph={state.graph}
          value={scopeValue(state.scope)}
          name={graphTitle(state)}
          onPick={(scope) => {
            view.pushSearchParams(paramsForScope(scope));
          }}
        />
      }
      // A narrow screen has room for the filters beside the title, so the bar takes one row.
      {...{ [narrow ? 'actions' : 'controls']: <GraphFilters orgId={orgId} state={state} /> }}
    />
  );
}

/** Props for {@link WorkGraphZoom}. */
export interface WorkGraphZoomProps {
  readonly levels: readonly ZoomLevel[];
  readonly level: ZoomLevel;
  readonly labels: Readonly<Record<ZoomLevel, string>>;
  readonly onLevel: (level: ZoomLevel) => void;
  /** Go back to the whole graph. Left out where there is nothing to fit. */
  readonly onFit?: () => void;
  /** Explain the colours of Tasks while they are too small to have words. */
  readonly legend?: boolean;
}

/** Jump to a zoom level by name, or back to the whole graph. */
export function WorkGraphZoom({
  levels,
  level,
  labels,
  onLevel,
  onFit,
  legend = false,
}: WorkGraphZoomProps): JSX.Element {
  return (
    <Surface
      tone="floating"
      elevation="floating"
      shape="small"
      className="pointer-events-auto flex items-center gap-1 p-1"
    >
      <ExclusiveChoice
        label="Zoom to"
        value={level}
        onValueChange={(next) => {
          const chosen = levels.find((candidate) => candidate === next);
          if (chosen) onLevel(chosen);
        }}
        items={levels.map((value) => ({ value, label: labels[value] }))}
        // The bar is already a box, so the choices sit in it directly, as far from its edges as the
        // button beside them.
        className="gap-1 bg-transparent p-0"
      />
      {onFit === undefined ? null : (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          iconOnly
          aria-label="Show everything"
          title="Show everything"
          onClick={onFit}
        >
          <FitScreen aria-hidden="true" />
        </Button>
      )}
      {legend ? <Legend /> : null}
    </Surface>
  );
}

function scopeOptions(graph: WorkGraphOut | undefined): readonly PickerOption[] {
  if (graph === undefined) return [];
  const list = (
    kind: string,
    group: string,
    items: readonly { readonly id: string; readonly name: string }[],
  ) => items.map((item) => ({ value: `${kind}:${item.id}`, label: item.name, group }));
  return [
    { value: WHOLE_WORKSPACE, label: 'All work' },
    ...list('initiative', 'Initiatives', graph.initiatives),
    ...list('program', 'Programs', graph.programs),
    ...list('project', 'Projects', graph.projects),
  ];
}

/** Where the back button goes: the page this graph was opened from. */
function backTarget(orgId: string, state: WorkGraphViewState) {
  if (state.focusTaskId !== null) {
    return { href: `/orgs/${orgId}/tasks/${state.focusTaskId}`, label: 'Back to task' };
  }
  if (state.scope === undefined) {
    return { href: `/orgs/${orgId}/my-work`, label: 'Back to workspace' };
  }
  const { kind, id } = state.scope;
  return { href: `/orgs/${orgId}/${kind}s/${id}`, label: `Back to ${kind}` };
}

/**
 * Put the question of what is missing to Athena, which asks before it changes anything. The draft is
 * left for the person to read and send.
 */
function SuggestDependencies({ orgId, state }: WorkGraphBarProps): JSX.Element | null {
  const athena = useOptionalAthenaPanel();
  if (athena === null || !state.people.canEdit) return null;
  return (
    <DropdownMenuItem
      onSelect={() => {
        athena.openAthena(
          { workspaceId: orgId },
          `Look through the open tasks in ${scopeName(state.graph, state.scope) ?? 'this workspace'} and list dependencies that look like they are missing, with a reason for each. Ask me before adding any.`,
        );
      }}
    >
      Ask Athena for missing dependencies
    </DropdownMenuItem>
  );
}

/** Search, filters, and how the graph is divided. */
function GraphFilters({ orgId, state }: WorkGraphBarProps): JSX.Element {
  const { view } = state;
  return (
    <FilterToolbar
      catalog={state.catalog}
      state={view.state}
      onFiltersChange={view.setFilters}
      onGroupByChange={view.setGroupBy}
      onSortChange={view.setSort}
      buttonVariant="ghost"
      leading={
        <CanvasSearchField
          value={state.search}
          onChange={state.setSearch}
          label="Search this graph"
        />
      }
      displayExtras={
        <>
          <DropdownMenuSeparator />
          <DropdownMenuCheckboxItem
            checked={state.closed}
            onCheckedChange={(checked) => {
              view.setSearchParam('closed', checked ? 'true' : null);
            }}
          >
            Show completed tasks
          </DropdownMenuCheckboxItem>
          <SuggestDependencies orgId={orgId} state={state} />
        </>
      }
    />
  );
}

const LEGEND = [
  { label: 'Not blocked', swatch: 'bg-state-started' },
  { label: 'Blocked', swatch: 'bg-outline' },
] as const;

/** What the colour of a Task means when it is too small to have words. */
function Legend(): JSX.Element {
  return (
    <span className="text-on-surface-variant text-label-large flex items-center gap-3 px-2">
      {LEGEND.map(({ label, swatch }) => (
        <span key={label} className="flex items-center gap-1.5">
          <span aria-hidden="true" className={`rounded-corner-xs h-2 w-4 ${swatch}`} />
          {label}
        </span>
      ))}
    </span>
  );
}
