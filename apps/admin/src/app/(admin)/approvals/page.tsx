'use client';

import { CheckCircle2 } from '@docket/ui/icons';
import { Badge, Button, ControlGroup, Row, Stack, Surface, Text } from '@docket/ui/primitives';
import Link from 'next/link';
import { type JSX } from 'react';

import { AsyncContent, ListSkeleton, QueryErrorBanner } from '@/components/admin-feedback';
import { AdminPage, AdminPageHeader, AdminSection } from '@/components/admin-page';
import { api } from '@/lib/api';
import { formatTimestamp } from '@/lib/lifecycle';
import { STALE, apiQueryOptions, queryKeys, useApiMutation, useApiQuery } from '@/lib/query';
import type { AdminApprovals } from '@/lib/types';

const approvalsDef = apiQueryOptions(
  queryKeys.approvals(),
  () => api.admin.approvals.$get(),
  'Could not load the approvals queue.',
  { staleTime: STALE.volatile },
);

/**
 * Operator approvals and awaiting-approval triage queue (`/approvals`).
 */
export default function ApprovalsPage(): JSX.Element {
  const approvals = useApiQuery(approvalsDef);

  const decideNotification = useApiMutation(
    (variables: { readonly id: string; readonly decision: 'approved' | 'rejected' }) =>
      api.admin.notifications[':id'].decision.$put({
        param: { id: variables.id },
        json: { decision: variables.decision },
      }),
    'Could not record notification decision.',
    {
      invalidates: [queryKeys.approvals(), queryKeys.notifications()],
    },
  );

  const data: AdminApprovals = approvals.data ?? {
    pendingNotifications: [],
    pendingDiscounts: [],
    stuckSessions: [],
  };

  return (
    <AdminPage width="list">
      <AdminPageHeader
        title="Approvals"
        description="Pending announcement reviews, discount applications, and agent sessions waiting on a person."
      />

      {approvals.error ? (
        <QueryErrorBanner
          error={approvals.error}
          fallback="Could not load the approvals queue."
          onRetry={() => void approvals.refetch()}
        />
      ) : null}
      {decideNotification.error ? (
        <QueryErrorBanner
          error={decideNotification.error}
          fallback="Could not record notification decision."
        />
      ) : null}

      <AsyncContent
        loading={approvals.isPending}
        empty={false}
        skeleton={<ListSkeleton rows={4} />}
        emptyState={
          <Text as="p" token="body-medium" tone="muted">
            Nothing awaiting approval.
          </Text>
        }
      >
        <Stack gap={6}>
          <PendingAnnouncementsSection
            items={data.pendingNotifications}
            pending={decideNotification.isPending}
            onDecide={(id, decision) => {
              decideNotification.mutate({ id, decision });
            }}
          />
          <PendingDiscountsSection items={data.pendingDiscounts} />
          <StuckSessionsSection items={data.stuckSessions} />
        </Stack>
      </AsyncContent>
    </AdminPage>
  );
}

function PendingAnnouncementsSection({
  items,
  pending,
  onDecide,
}: {
  readonly items: AdminApprovals['pendingNotifications'];
  readonly pending: boolean;
  readonly onDecide: (id: string, decision: 'approved' | 'rejected') => void;
}): JSX.Element {
  return (
    <AdminSection
      title="Pending announcements"
      description="Draft and scheduled notices awaiting review."
    >
      {items.length === 0 ? (
        <Text as="p" token="body-medium" tone="muted">
          No pending announcements.
        </Text>
      ) : (
        <Stack gap={2}>
          {items.map((item) => (
            <Surface key={item.id} tone="well" shape="small" pad="comfortable">
              <Row align="center" justify="between" gap={3} className="flex-wrap">
                <Stack gap={1}>
                  <Row gap={2} align="center" className="flex-wrap">
                    <Text as="p" token="label-large">
                      {item.subject}
                    </Text>
                    <Badge variant="secondary">{item.status}</Badge>
                    <Badge variant="outline">{item.priority}</Badge>
                  </Row>
                  <Text as="p" token="body-medium" tone="muted">
                    Created {formatTimestamp(item.createdAt)}
                  </Text>
                </Stack>
                <ControlGroup wrap>
                  <Button
                    controlSize="sm"
                    disabled={pending}
                    onClick={() => {
                      onDecide(item.id, 'approved');
                    }}
                  >
                    Approve
                  </Button>
                  <Button
                    variant="secondary"
                    controlSize="sm"
                    disabled={pending}
                    onClick={() => {
                      onDecide(item.id, 'rejected');
                    }}
                  >
                    Reject
                  </Button>
                </ControlGroup>
              </Row>
            </Surface>
          ))}
        </Stack>
      )}
    </AdminSection>
  );
}

function PendingDiscountsSection({
  items,
}: {
  readonly items: AdminApprovals['pendingDiscounts'];
}): JSX.Element {
  return (
    <AdminSection
      title="Discount applications"
      description="Submitted or awaiting applicant reply in the finance queue."
    >
      {items.length === 0 ? (
        <Text as="p" token="body-medium" tone="muted">
          No pending discount applications.
        </Text>
      ) : (
        <Stack gap={2}>
          {items.map((item) => (
            <Surface key={item.id} tone="well" shape="small" pad="comfortable">
              <Row align="center" justify="between" gap={3} className="flex-wrap">
                <Stack gap={1}>
                  <Row gap={2} align="center" className="flex-wrap">
                    <Text as="p" token="label-large">
                      {item.organizationName}
                    </Text>
                    <Badge variant="secondary">{item.programKey}</Badge>
                    <Badge variant="outline">{item.status.replaceAll('_', ' ')}</Badge>
                  </Row>
                  <Text as="p" token="body-medium" tone="muted">
                    Submitted {formatTimestamp(item.createdAt)}
                  </Text>
                </Stack>
                <Button variant="secondary" controlSize="sm" asChild>
                  <Link href="/discounts">Review in discounts</Link>
                </Button>
              </Row>
            </Surface>
          ))}
        </Stack>
      )}
    </AdminSection>
  );
}

function StuckSessionsSection({
  items,
}: {
  readonly items: AdminApprovals['stuckSessions'];
}): JSX.Element {
  return (
    <AdminSection
      title="Awaiting approval sessions"
      description="Agent sessions currently parked on a human decision."
    >
      {items.length === 0 ? (
        <Text as="p" token="body-medium" tone="muted">
          No agent sessions awaiting approval.
        </Text>
      ) : (
        <Stack gap={2}>
          {items.map((session) => (
            <Surface key={session.id} tone="well" shape="small" pad="comfortable">
              <Row align="center" justify="between" gap={3} className="flex-wrap">
                <Stack gap={1}>
                  <Row gap={2} align="center" className="flex-wrap">
                    <CheckCircle2 className="text-state-started size-4" />
                    <Text as="p" token="label-large">
                      {session.organizationName ?? 'Personal Athena'}
                    </Text>
                    <Badge variant="secondary">{session.kind}</Badge>
                    <Badge variant="outline">{session.trigger}</Badge>
                  </Row>
                  <Text as="p" token="body-medium" tone="muted">
                    Session {session.id} · Opened {formatTimestamp(session.createdAt)}
                  </Text>
                </Stack>
                {session.organizationId ? (
                  <Button variant="secondary" controlSize="sm" asChild>
                    <Link href={`/orgs/${session.organizationId}`}>Open organization</Link>
                  </Button>
                ) : null}
              </Row>
            </Surface>
          ))}
        </Stack>
      )}
    </AdminSection>
  );
}
