'use client';

import type { JSX } from 'react';

import { InitiativeAttentionBand } from '@/components/initiatives/initiative-attention-band';
import { WorkViewPage } from '@/components/work-views/work-view-page';
import { useTypedRoute } from '@/lib/app-location';

/** Render the Initiative hierarchy through the typed server view system. */
export default function InitiativesClient(): JSX.Element {
  const {
    params: { orgId },
  } = useTypedRoute('/orgs/[orgId]/initiatives');
  return (
    <div className="flex h-full min-h-0 flex-col">
      <InitiativeAttentionBand orgId={orgId} />
      <div className="min-h-0 flex-1">
        <WorkViewPage organizationId={orgId} target="initiative" />
      </div>
    </div>
  );
}
