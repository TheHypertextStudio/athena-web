'use client';

import { type JSX } from 'react';

import { WorkspaceTimeReportsSection } from '@/components/settings/workspace-time-reports-section';
import { useTypedRoute } from '@/lib/app-location';

/** Workspace-scoped recipient Time Ledger report snapshots (`/orgs/[orgId]/time-reports`). */
export default function WorkspaceTimeReportsPage(): JSX.Element {
  const {
    params: { orgId },
  } = useTypedRoute('/orgs/[orgId]/time-reports');
  return <WorkspaceTimeReportsSection orgId={orgId} />;
}
