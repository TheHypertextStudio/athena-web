'use client';

/** `today/working-now` — what agents are working on right now. */
import { ActorAvatar, EntityList, EntityListRow, RowMeta } from '@docket/ui/components';
import type { JSX } from 'react';

import Link from '@/components/docket-link';
import { OrgChip } from '@/components/org-chip';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, useLiveApiQuery } from '@/lib/query';

import { TodaySection } from './today-section';
import { machineQueueLabel, type WorkingRow, workingRows } from './working-items';

/** The most sessions, and the most claims, the API returns in one read. */
const WORKING_LIMIT = '100';
/** Agents report a step every few seconds to minutes; this keeps the list current. */
const REFRESH_MS = 15_000;

/** Props for {@link WorkingNow}. */
export interface WorkingNowProps {
  /** Resolve a workspace's display name for the row chip. */
  readonly orgName: (orgId: string) => string;
}

/** Props for {@link AgentRow}. */
interface AgentRowProps extends WorkingNowProps {
  readonly row: WorkingRow;
}

/** One piece of work: its Task, who is on it, and the step they are at. */
function AgentRow({ row, orgName }: AgentRowProps): JSX.Element {
  const { href, organizationId } = row;
  return (
    <EntityListRow
      leading={<ActorAvatar kind="agent" name={row.agentName} size={20} />}
      title={row.title}
      subtitle={`${row.agentName}: ${row.step}`}
      wrap="all"
      {...(organizationId === null
        ? {}
        : {
            meta: (
              <RowMeta>
                <OrgChip orgId={organizationId} name={orgName(organizationId)} />
              </RowMeta>
            ),
          })}
      {...(href === null
        ? { interactive: false }
        : { href, render: (props) => <Link {...props} href={href} /> })}
    />
  );
}

/** The agents at work and the Tasks waiting for the person's machine, or nothing when idle. */
export function WorkingNow({ orgName }: WorkingNowProps): JSX.Element | null {
  const { data } = useLiveApiQuery(
    apiQueryOptions(
      queryKeys.hubWorking(),
      () => api.v1.hub.working.$get({ query: { limit: WORKING_LIMIT } }),
      'Could not load the agents working now.',
    ),
    REFRESH_MS,
  );
  if (!data) return null;
  const rows = workingRows(data, new Date());
  const queue = machineQueueLabel(data.latticeQueued);
  if (rows.length === 0 && queue === null) return null;
  return (
    <TodaySection id="working-heading" heading="Working" count={rows.length || undefined}>
      {rows.length > 0 ? (
        <EntityList aria-label="Working" tone="tonal">
          {rows.map((row) => (
            <AgentRow key={row.id} row={row} orgName={orgName} />
          ))}
        </EntityList>
      ) : null}
      {queue === null ? null : <p className="text-on-surface-variant text-body-medium">{queue}</p>}
    </TodaySection>
  );
}
