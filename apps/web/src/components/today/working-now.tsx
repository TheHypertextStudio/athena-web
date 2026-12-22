'use client';

/** `today/working-now` — what agents are working on right now. */
import { ActorAvatar, EntityList, EntityListRow, RowMeta } from '@docket/ui/components';
import { Button } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import Link from '@/components/docket-link';
import { OrgChip } from '@/components/org-chip';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, useLiveApiQuery } from '@/lib/query';

import { TodaySection } from './today-section';
import { WorkContextDialog } from './work-context-dialog';
import { machineLabel, type WorkingRow, workingRows } from './working-items';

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
  readonly onAddContext: () => void;
}

/** One piece of work: its Task, who is on it, and the step they are at. */
function AgentRow({ row, orgName, onAddContext }: AgentRowProps): JSX.Element {
  const { href, organizationId } = row;
  return (
    <EntityListRow
      leading={<ActorAvatar kind="agent" name={row.agentName} size={20} />}
      title={row.title}
      subtitle={`${row.agentName}: ${row.step}`}
      wrap="all"
      {...(row.contextTarget === null
        ? {}
        : {
            trailing: (
              <Button
                size="sm"
                variant="ghost"
                onClick={(event) => {
                  // The row around this button is a link to the Task.
                  event.preventDefault();
                  event.stopPropagation();
                  onAddContext();
                }}
              >
                Add context
              </Button>
            ),
          })}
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
  const [adding, setAdding] = useState<WorkingRow | null>(null);
  if (!data) return null;
  const rows = workingRows(data, new Date());
  const machine = machineLabel(data);
  if (rows.length === 0 && machine === null) return null;
  return (
    <TodaySection id="working-heading" heading="Working" count={rows.length || undefined}>
      {rows.length > 0 ? (
        <EntityList aria-label="Working" tone="tonal">
          {rows.map((row) => (
            <AgentRow
              key={row.id}
              row={row}
              orgName={orgName}
              onAddContext={() => {
                setAdding(row);
              }}
            />
          ))}
        </EntityList>
      ) : null}
      {machine === null ? null : (
        <p className="text-on-surface-variant text-body-medium">{machine}</p>
      )}
      {adding?.contextTarget ? (
        <WorkContextDialog
          target={adding.contextTarget}
          title={adding.title}
          agentName={adding.agentName}
          shared={adding.shared}
          onClose={() => {
            setAdding(null);
          }}
        />
      ) : null}
    </TodaySection>
  );
}
