'use client';

/**
 * Compact "Needs your attention" horizontal band rendered above the Initiatives overview roster.
 *
 * Reads the server-ranked `attention` slice from `GET /v1/orgs/:orgId/initiatives/overview`,
 * which orders `off_track` and `at_risk` active Initiatives ahead of active Initiatives whose
 * latest update is overdue for their `updateCadence`, capped at four items. Hidden when empty.
 */
import type { InitiativeAttentionItem } from '@docket/work/initiative-contract';
import { Badge, Surface } from '@docket/ui/primitives';
import type { JSX } from 'react';

import DocketLink from '@/components/docket-link';
import { api } from '@/lib/api';
import { initiativeOverviewDef } from '@/lib/fetch-initiative-overview';
import { useApiQuery } from '@/lib/query';

const MAX_ATTENTION_ITEMS = 4;

const SEVERITY_LABEL: Record<InitiativeAttentionItem['severity'], string> = {
  off_track: 'Off track',
  at_risk: 'At risk',
  stale: 'Update overdue',
};

const SEVERITY_VARIANT: Record<
  InitiativeAttentionItem['severity'],
  'destructive' | 'outline' | 'secondary'
> = {
  off_track: 'destructive',
  at_risk: 'outline',
  stale: 'secondary',
};

/** Props for {@link InitiativeAttentionBand}. */
export interface InitiativeAttentionBandProps {
  /** Workspace organization id owning the Initiatives overview context. */
  readonly orgId: string;
}

/**
 * Render up to four Initiatives needing executive attention, or nothing when all are healthy.
 *
 * @param props - The {@link InitiativeAttentionBandProps}.
 * @returns the compact attention band, or `null` when no Initiatives need attention.
 */
export function InitiativeAttentionBand({
  orgId,
}: InitiativeAttentionBandProps): JSX.Element | null {
  const overviewQ = useApiQuery(initiativeOverviewDef(orgId, api));
  const items = (overviewQ.data?.attention ?? []).slice(0, MAX_ATTENTION_ITEMS);
  if (items.length === 0) return null;

  return (
    <section
      aria-label="Needs your attention"
      className="shrink-0 px-3 pt-4 @2xl:px-6 @2xl:pt-6 @4xl:px-8"
    >
      <div className="mb-2 flex items-center gap-2">
        <h2 className="text-on-surface text-label-large">Needs your attention</h2>
        <span className="text-on-surface-variant text-label-medium tabular-nums">
          {items.length}
        </span>
      </div>
      <div className="grid grid-cols-1 gap-2 @2xl:grid-cols-2 @5xl:grid-cols-4">
        {items.map((item) => (
          <AttentionCard key={item.initiativeId} orgId={orgId} item={item} />
        ))}
      </div>
    </section>
  );
}

/** Props for {@link AttentionCard}. */
interface AttentionCardProps {
  readonly orgId: string;
  readonly item: InitiativeAttentionItem;
}

/** One compact clickable card inside {@link InitiativeAttentionBand}. */
function AttentionCard({ orgId, item }: AttentionCardProps): JSX.Element {
  return (
    <DocketLink
      href={`/orgs/${orgId}/initiatives/${item.initiativeId}`}
      className="focus-visible:ring-ring block rounded-xl outline-none focus-visible:ring-2"
    >
      <Surface
        tone="card"
        shape="large"
        pad="tight"
        className="hover:bg-surface-container-high flex h-full flex-col gap-1.5 px-3 py-2.5 transition-colors"
      >
        <div className="flex items-center justify-between gap-2">
          <Badge variant={SEVERITY_VARIANT[item.severity]}>{SEVERITY_LABEL[item.severity]}</Badge>
          {item.parentInitiativeName ? (
            <span className="text-on-surface-variant text-label-medium truncate">
              {item.parentInitiativeName}
            </span>
          ) : null}
        </div>
        <span className="text-on-surface text-body-medium-emphasized truncate">{item.title}</span>
        {item.excerpt ? (
          <p className="text-on-surface-variant text-body-small line-clamp-1">{item.excerpt}</p>
        ) : null}
      </Surface>
    </DocketLink>
  );
}
