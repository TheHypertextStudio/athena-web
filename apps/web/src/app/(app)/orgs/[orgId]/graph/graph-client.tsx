'use client';

import type { JSX } from 'react';

import WorkGraphPage from '@/components/work-graph/work-graph-page';
import { useTypedRoute } from '@/lib/app-location';

/**
 * The work graph route's entry point.
 *
 * @remarks
 * It takes no props, because offline the route table mounts it with no server render. Everything it
 * shows comes from the link: the workspace from the path, and the view from the query string.
 *
 * @returns the work graph for the current link.
 */
export default function GraphClient(): JSX.Element {
  const {
    params: { orgId },
  } = useTypedRoute('/orgs/[orgId]/graph');
  return <WorkGraphPage key={orgId} orgId={orgId} />;
}
