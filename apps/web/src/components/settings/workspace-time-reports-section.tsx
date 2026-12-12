'use client';

/**
 * Recipient-scoped immutable Time Ledger reports submitted to this workspace
 * (`GET /v1/orgs/:orgId/time-submissions`).
 */
import type { TimeSubmissionRecipientOut } from '../../lib/contracts/time';
import { Badge, Button, Row, Skeleton, Surface, Text } from '@docket/ui/primitives';
import { type JSX } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { formatDuration } from '@/components/time-tracking/format-duration';
import { api } from '@/lib/api';
import { STALE, apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

interface WorkspaceTimeReportsSectionProps {
  readonly orgId: string;
}

interface RecipientReportCardProps {
  readonly report: TimeSubmissionRecipientOut;
}

/** Render recipient-scoped submitted time report snapshots for an organization. */
export function WorkspaceTimeReportsSection({
  orgId,
}: WorkspaceTimeReportsSectionProps): JSX.Element {
  const reportsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.orgTimeSubmissions(orgId),
      () => api.v1.orgs[':orgId']['time-submissions'].$get({ param: { orgId } }),
      'Could not load workspace time reports.',
      { staleTime: STALE.standard },
    ),
  );

  if (reportsQ.isPending) {
    // placeholder: workspace time-report snapshots are loaded asynchronously from the API
    return (
      <div className="flex flex-col gap-3 p-6">
        <Skeleton className="h-7 w-48" />
        <Skeleton className="h-24 w-full" />
      </div>
    );
  }

  if (reportsQ.isError) {
    return (
      <div className="p-6">
        <QueryLoadFailure title="Submitted time reports" query={reportsQ} />
      </div>
    );
  }

  const reports = reportsQ.data.items;

  return (
    <div className="mx-auto flex max-w-4xl flex-col gap-5 p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <Text as="h1" token="headline-small">
            Submitted time reports
          </Text>
          <Text as="p" token="body-medium" tone="muted">
            Immutable allocation credits submitted to this workspace. Private contributor logs
            remain private.
          </Text>
        </div>
        <Button variant="secondary" size="sm" onClick={() => void reportsQ.refetch()}>
          Refresh
        </Button>
      </div>

      {reports.length === 0 ? (
        <Surface tone="card" shape="medium" pad="roomy">
          <Text token="body-medium" tone="muted">
            No time reports have been submitted to this workspace yet.
          </Text>
        </Surface>
      ) : (
        <div className="flex flex-col gap-3">
          {reports.map((report) => (
            <RecipientReportCard key={report.id} report={report} />
          ))}
        </div>
      )}
    </div>
  );
}

function RecipientReportCard({ report }: RecipientReportCardProps): JSX.Element {
  const totalMs = report.items.reduce((sum, item) => sum + item.durationMs, 0);
  return (
    <Surface tone="card" shape="medium" pad="roomy" className="flex flex-col gap-3">
      <Row align="center" justify="between" gap={3} className="flex-wrap">
        <div className="flex flex-wrap items-center gap-2">
          <Text token="title-small">{report.measure.replaceAll('_', ' ')}</Text>
          <Badge variant="secondary">{report.status}</Badge>
          <Text token="body-medium" tone="muted">
            {new Date(report.periodStartsAt).toLocaleDateString()} –{' '}
            {new Date(report.periodEndsAt).toLocaleDateString()} ({report.timezone})
          </Text>
        </div>
        <Text token="label-large" numeric>
          {formatDuration(totalMs)}
        </Text>
      </Row>
      <ul className="flex flex-col gap-1">
        {report.items.map((item, idx) => (
          <li
            key={`${report.id}-${String(idx)}`}
            className="flex items-center justify-between gap-2"
          >
            <Text token="body-medium" tone="muted">
              {item.targetKind ?? 'credit'} · {item.targetId ?? 'unassigned'} (
              {(item.basisPoints / 100).toFixed(0)}%)
            </Text>
            <Text token="body-medium" numeric>
              {formatDuration(item.durationMs)}
            </Text>
          </li>
        ))}
      </ul>
    </Surface>
  );
}
