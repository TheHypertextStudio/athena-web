/**
 * The work graph page: server entry (SSR prefetch and hydration).
 *
 * @remarks
 * The scope, filters and grouping come from the query string and are applied on the device, so the
 * server warms the same whole-workspace read for every link. A failed prefetch is harmless: the
 * client fetches on mount.
 *
 * @see `docs/engineering/specs/work-graph.md`
 */
import { HydrationBoundary } from '@tanstack/react-query';
import { type JSX, Suspense } from 'react';

import { workGraphKey } from '@/components/work-graph/work-graph-key';
import { unwrap } from '@/lib/query-core';
import { dehydrate, getServerApi, getServerQueryClient } from '@/lib/query-server';

import GraphClient from './graph-client';

/** The route's path values. */
interface GraphRouteParams {
  orgId: string;
}

/** The query values the server render reads. */
interface GraphSearchParams {
  closed?: string;
}

/** Props for {@link GraphPage}. */
interface GraphPageProps {
  readonly params: Promise<GraphRouteParams>;
  readonly searchParams: Promise<GraphSearchParams>;
}

/**
 * The work graph page (Server Component).
 *
 * @param props - The route params and search params (async in Next 16).
 * @returns the hydrated graph.
 */
export default async function GraphPage({
  params,
  searchParams,
}: GraphPageProps): Promise<JSX.Element> {
  const { orgId } = await params;
  const closed = (await searchParams).closed === 'true';
  const queryClient = getServerQueryClient();
  const api = await getServerApi();
  await queryClient.prefetchQuery({
    queryKey: workGraphKey(orgId, closed),
    queryFn: () =>
      unwrap(
        () =>
          api.v1.orgs[':orgId']['work-graph'].$get({
            param: { orgId },
            query: closed ? { closed: 'true' } : {},
          }),
        'Could not load the work graph.',
      ),
  });
  return (
    <HydrationBoundary state={dehydrate(queryClient)}>
      {/*
        The graph reads `useSearchParams`, which opts an un-suspended page out of prerendering and
        makes the server and client trees disagree about generated ids. This boundary keeps that
        to the graph.
      */}
      <Suspense fallback={null}>
        <GraphClient />
      </Suspense>
    </HydrationBoundary>
  );
}
