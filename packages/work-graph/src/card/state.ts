/** What a graph in a card shows, and what the person has changed about it since it opened. */
import type { WorkGraphScope } from '@docket/work/work-graph-contract';
import { findField, labelForValue, type ViewFilterTerm } from '@docket/work/view-fields';

import { WORK_GRAPH_META_KEY, type WorkGraphCardData } from '../card-data';
import { workGraphCatalog, type WorkGraphField } from '../catalog';
import type { ColumnSection } from '../column';
import { type FactBook, factBook } from '../facts';
import { buildWorkGraphModel, type WorkGraphModel } from '../model';
import type { ToolResult } from './host';

/** The parts of a view a person can change without asking the server again. */
export interface CardView {
  readonly groupBy: string | null;
  readonly filters: readonly ViewFilterTerm[];
  readonly search: string;
}

/** The work ready to draw. */
export interface CardScene {
  readonly catalog: readonly WorkGraphField[];
  readonly groupBy: WorkGraphField | null;
  readonly model: WorkGraphModel;
  readonly book: FactBook;
}

/** Read the graph out of a tool's result, or null when the assistant left it out. */
export function cardDataIn(result: ToolResult): WorkGraphCardData | null {
  const data = result._meta?.[WORK_GRAPH_META_KEY];
  if (typeof data !== 'object' || data === null || !('graph' in data)) return null;
  // Docket's own server wrote it, and a card is only ever served with the server it came from.
  return data as WorkGraphCardData;
}

/** The scope a graph has, which is nothing for a Task or a whole workspace. */
export function scopeOf({ about }: WorkGraphCardData): WorkGraphScope | undefined {
  return about === null || about.kind === 'task'
    ? undefined
    : ({ kind: about.kind, id: about.id } as WorkGraphScope);
}

/**
 * Work out what to draw.
 *
 * @param locale - The language of the assistant's app, when it says.
 */
export function cardScene(
  data: WorkGraphCardData,
  view: CardView,
  locale: string | undefined,
): CardScene {
  const scope = scopeOf(data);
  const catalog = workGraphCatalog(data.graph, data.names, scope?.kind === 'project');
  const field = view.groupBy === null ? undefined : findField(catalog, view.groupBy);
  const groupBy = (field as WorkGraphField | undefined) ?? null;
  // With only Projects here, the server has already applied the filters to their Tasks.
  const narrowed = data.holds === 'projects';
  return {
    catalog,
    groupBy: groupBy?.groupable === true ? groupBy : null,
    book: factBook({
      graph: data.graph,
      names: data.names,
      waiting: new Map(Object.entries(data.waiting)),
      locale,
    }),
    model: buildWorkGraphModel({
      orgId: data.orgId,
      graph: data.graph,
      catalog,
      scope,
      view: {
        filters: narrowed ? [] : view.filters,
        search: narrowed ? '' : view.search,
        groupBy: groupBy?.groupable === true ? groupBy : null,
        focusTaskId: data.about?.kind === 'task' ? data.about.id : null,
      },
    }),
  };
}

/** What to change when asking the server for another graph. */
export interface RequestChanges {
  readonly show?: WorkGraphCardData['show'];
  readonly scope?: RequestScope | null;
}

/** The arguments that ask `view_work_graph` for this graph, with some changes. */
export function requestFor(
  data: WorkGraphCardData,
  view: CardView,
  { show = data.show, scope }: RequestChanges = {},
) {
  const about = scope === undefined ? data.about : scope;
  return {
    orgId: data.orgId,
    ...(about === null ? {} : { scope: { kind: about.kind, id: about.id } }),
    show,
    // A field of one graph, such as a Project's milestones, may not be there in another.
    ...(scope === undefined ? { groupBy: view.groupBy ?? 'none' } : {}),
    filters: scope === undefined ? requestFilters(view.filters) : [],
    search: scope === undefined ? view.search : '',
  };
}

/** What the assistant is told is on screen: the graph's request, and what is selected in it. */
export function contextFor(
  data: WorkGraphCardData,
  view: CardView,
  { model }: CardScene,
  selectedId: string | null,
) {
  const task = selectedId === null ? undefined : model.tasks.get(selectedId);
  const box = selectedId === null ? undefined : model.boxes.get(selectedId);
  const chosen = task ?? box;
  const selected =
    chosen === undefined
      ? null
      : { ...(task ? { kind: 'task' } : {}), id: chosen.id, title: chosen.title };
  return { ...requestFor(data, view), selected };
}

/** Turn one value of a filter on or off. A filter with no values left is removed. */
export function toggleFilter(
  filters: readonly ViewFilterTerm[],
  field: string,
  value: string,
): readonly ViewFilterTerm[] {
  const term = filters.find((item) => item.field === field);
  if (term === undefined) return [...filters, { field, op: 'in', value: [value] }];
  const values = valuesOf(term);
  const next = values.includes(value)
    ? values.filter((item) => item !== value)
    : [...values, value];
  return filters.flatMap((item) => {
    if (item !== term) return [item];
    return next.length === 0 ? [] : [{ ...item, value: next }];
  });
}

/** Whether a filter has a value on. */
export function filterHas(
  filters: readonly ViewFilterTerm[],
  field: string,
  value: string,
): boolean {
  const term = filters.find((item) => item.field === field);
  return term !== undefined && valuesOf(term).includes(value);
}

/** Say a filter in words, such as "Team: Design, Web". */
export function filterText(field: WorkGraphField, term: ViewFilterTerm): string {
  const names = valuesOf(term).map((value) => labelForValue(field, value));
  const not = term.op === 'nin' || term.op === 'neq' ? 'not ' : '';
  return `${field.label}: ${not}${names.join(', ')}`;
}

/** The first rows of the column, for a card that must stay short. */
export function firstRows(sections: readonly ColumnSection[], limit: number) {
  const shown: ColumnSection[] = [];
  let left = limit;
  for (const section of sections) {
    if (left <= 0) break;
    const rows = section.rows.slice(0, left);
    const ids = new Set(rows.map((row) => row.id));
    const links = section.links.filter((link) => ids.has(link.from) && ids.has(link.to));
    shown.push({ ...section, rows, links });
    left -= rows.length;
  }
  return shown;
}

/** The levels of the column below a box: its Projects for a group, or its Tasks. */
export function levelBelow(model: WorkGraphModel, boxId: string): 'containers' | 'tasks' {
  return model.map.containers.some((container) => container.id === boxId) ? 'tasks' : 'containers';
}

/** The item a request limits the graph to. */
interface RequestScope {
  readonly kind: string;
  readonly id: string;
}

const valuesOf = ({ value }: ViewFilterTerm): readonly string[] =>
  (Array.isArray(value) ? (value as unknown[]) : [value]).map(String);

/** The filters of a view, as `view_work_graph` takes them. */
function requestFilters(filters: readonly ViewFilterTerm[]) {
  return filters.map((term) => ({
    field: term.field,
    values: valuesOf(term).map((value) => (value === '__none__' ? 'none' : value)),
    not: term.op === 'nin' || term.op === 'neq',
  }));
}
