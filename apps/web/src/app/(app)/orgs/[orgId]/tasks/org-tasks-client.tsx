'use client';

import { ProjectId } from '@docket/work/ids';
import type { JSX } from 'react';
import { useMemo } from 'react';

import { WorkViewPage } from '@/components/work-views/work-view-page';
import type { WorkViewFilterFor } from '@/components/work-views/view-state';
import { useAppLocation, useTypedRoute } from '@/lib/app-location';

/** Render the organization Task roster through the typed server view system. */
export default function OrgTasksClient(): JSX.Element {
  const {
    params: { orgId },
  } = useTypedRoute('/orgs/[orgId]/tasks');
  const { searchParams } = useAppLocation();
  const rawProjectId = searchParams.get('projectId');
  const projectFilter = useMemo<WorkViewFilterFor<'task'> | null>(() => {
    if (!rawProjectId) return null;
    const parsed = ProjectId.safeParse(rawProjectId);
    if (!parsed.success) return null;
    return { kind: 'predicate', field: 'project', operator: 'is', operand: parsed.data };
  }, [rawProjectId]);

  return <WorkViewPage organizationId={orgId} target="task" temporaryFilter={projectFilter} />;
}
