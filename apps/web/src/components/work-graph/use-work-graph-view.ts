'use client';

/** The view of the work graph: what the link asks for, turned into boxes and lines. */
import { scopeWorkGraph } from '@docket/work/work-graph';
import type { WorkGraphOut, WorkGraphScope } from '@docket/work/work-graph-contract';
import { useCallback, useMemo, useState } from 'react';

import { useViewState, type UseViewStateDefaults } from '@/components/views/use-view-state';
import { api } from '@/lib/api';
import { useAppSearchParams } from '@/lib/app-location';
import { labelsDef } from '@/components/labels/queries';
import { fetchAllAgents, fetchAllTeams } from '@/lib/org-collection-pages';
import { apiQueryOptions, queryKeys, useApiListQuery } from '@/lib/query';
import { useOrgCapability } from '@/lib/use-org-capability';
import { useOrgMembership } from '@/lib/use-org-membership';

import { factBook } from '@docket/work-graph/facts';
import { useWorkGraph } from './use-work-graph';
import {
  type WorkGraphField,
  workGraphCatalog,
  type WorkGraphNames,
} from '@docket/work-graph/catalog';
import type { GraphLookups } from './work-graph-labels';
import { buildWorkGraphModel, countWaiting, type WorkGraphModel } from '@docket/work-graph/model';
import { scopeFromParams } from './work-graph-scope';

/** How each scope is divided until a person or a link says otherwise. */
const DEFAULT_GROUP: Readonly<Record<WorkGraphScope['kind'] | 'workspace', UseViewStateDefaults>> =
  {
    workspace: { groupBy: { field: 'initiative' } },
    initiative: {},
    program: {},
    project: { groupBy: { field: 'milestone' } },
  };

/** People, teams and labels by name, and whether the viewer may change work. */
export interface WorkGraphPeople {
  readonly names: WorkGraphNames;
  readonly canEdit: boolean;
}

/** The state of the page, and the ways to change it. */
export interface WorkGraphViewState {
  readonly query: ReturnType<typeof useWorkGraph>;
  readonly graph: WorkGraphOut | undefined;
  readonly model: WorkGraphModel | null;
  readonly scope: WorkGraphScope | undefined;
  readonly focusTaskId: string | null;
  readonly closed: boolean;
  /** The zoom level the link asks for, which may name a level this graph does not have. */
  readonly zoom: string | null;
  readonly catalog: readonly WorkGraphField[];
  readonly groupBy: WorkGraphField | null;
  readonly search: string;
  readonly setSearch: (search: string) => void;
  readonly view: ReturnType<typeof useViewState>;
  readonly people: WorkGraphPeople;
  readonly lookups: GraphLookups;
  /** Changes when the graph shows something else, and not when its data is refreshed. */
  readonly viewKey: string;
}

/** Load the names the graph refers to by id. */
function usePeople(orgId: string): WorkGraphPeople {
  const { members, roles } = useOrgMembership(orgId);
  const agents = useApiListQuery(
    apiQueryOptions(
      queryKeys.agents(orgId),
      () => fetchAllAgents(api, orgId),
      'Could not load agents.',
    ),
  ).data?.items;
  const teams = useApiListQuery(
    apiQueryOptions(
      queryKeys.teams(orgId),
      () => fetchAllTeams(api, orgId),
      'Could not load teams.',
    ),
  ).data?.items;
  const labels = useApiListQuery(labelsDef(orgId)).data?.items;
  const canEdit = useOrgCapability(members, roles, 'contribute');
  return useMemo(() => {
    const people = [
      ...members.map((member) => ({ id: member.actorId, name: member.displayName })),
      ...(agents ?? []).map((agent) => ({ id: agent.actorId, name: 'Agent' })),
    ];
    return {
      names: {
        people,
        teams: (teams ?? []).map(({ id, name }) => ({ id, name })),
        labels: (labels ?? []).map(({ id, name, color }) => ({ id, name, color })),
      },
      canEdit,
    };
  }, [agents, canEdit, labels, members, teams]);
}

const NO_GRAPH: WorkGraphOut = {
  tasks: [],
  projects: [],
  programs: [],
  initiatives: [],
  milestones: [],
  workTypes: [],
  dependencies: [],
};

/**
 * Read the page's link and build what it asks for.
 *
 * @param orgId - The workspace.
 */
export function useWorkGraphView(orgId: string): WorkGraphViewState {
  const params = useAppSearchParams();
  const scope = useMemo(() => scopeFromParams((name) => params.get(name)), [params]);
  const focusTaskId = params.get('rootTaskId');
  const closed = params.get('closed') === 'true';
  const view = useViewState(DEFAULT_GROUP[scope?.kind ?? 'workspace']);
  // Held here so that typing never waits for the address bar, and written to the link as it changes.
  const [search, setSearchText] = useState(() => params.get('q') ?? '');
  const { setSearchParam } = view;
  const setSearch = useCallback(
    (next: string) => {
      setSearchText(next);
      setSearchParam('q', next === '' ? null : next);
    },
    [setSearchParam],
  );
  const zoom = params.get('zoom');
  const query = useWorkGraph(orgId, closed);
  const people = usePeople(orgId);
  const graph = query.data;

  const scoped = useMemo(() => scopeWorkGraph(graph ?? NO_GRAPH, scope), [graph, scope]);
  const catalog = useMemo(
    () => workGraphCatalog(scoped, people.names, scope?.kind === 'project'),
    [people.names, scope?.kind, scoped],
  );
  const groupKey = view.state.groupBy?.field;
  const groupBy = catalog.find((field) => field.key === groupKey && field.groupable) ?? null;
  const { filters } = view.state;
  const model = useMemo(
    () =>
      graph === undefined
        ? null
        : buildWorkGraphModel({
            orgId,
            graph: scoped,
            catalog,
            view: { filters, search, groupBy, focusTaskId },
            scope,
          }),
    [catalog, filters, focusTaskId, graph, groupBy, orgId, scope, scoped, search],
  );
  const lookups = useMemo((): GraphLookups => {
    const types = new Map((graph?.workTypes ?? []).map((type) => [type.id as string, type]));
    const whole = graph ?? NO_GRAPH;
    // Counted over the whole workspace, so that a filter or a scope never makes a Task look free.
    const book = factBook({ graph: whole, names: people.names, waiting: countWaiting(whole) });
    return { book, typeOf: (id) => types.get(id) };
  }, [graph, people.names]);
  const viewKey = JSON.stringify([scope, focusTaskId, closed, filters, groupBy?.key, search]);
  return {
    query,
    graph,
    model,
    scope,
    focusTaskId,
    closed,
    zoom,
    catalog,
    groupBy,
    search,
    setSearch,
    view,
    people,
    lookups,
    viewKey,
  };
}
