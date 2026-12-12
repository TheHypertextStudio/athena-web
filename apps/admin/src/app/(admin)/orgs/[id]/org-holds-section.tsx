'use client';

import {
  Badge,
  Button,
  ControlGroup,
  Field,
  Input,
  Row,
  Stack,
  Surface,
  Text,
} from '@docket/ui/primitives';
import { type JSX, type SyntheticEvent, useState } from 'react';

import { AsyncContent, ListSkeleton, QueryErrorBanner } from '@/components/admin-feedback';
import { AdminSection } from '@/components/admin-page';
import { ConfirmButton } from '@/components/confirm-button';
import { api } from '@/lib/api';
import { formatTimestamp } from '@/lib/lifecycle';
import { STALE, apiQueryOptions, queryKeys, useApiMutation, useApiQuery } from '@/lib/query';
import type { AdminHoldPage } from '@/lib/types';

function holdsDef(orgId: string) {
  return apiQueryOptions(
    queryKeys.orgHolds(orgId),
    () => api.admin.orgs[':id'].holds.$get({ param: { id: orgId } }),
    'Could not load retention holds.',
    { staleTime: STALE.volatile },
  );
}

/** Retention holds section inside an organization detail page. */
export function OrgRetentionHoldsSection({ orgId }: { readonly orgId: string }): JSX.Element {
  const [reason, setReason] = useState('');
  const holds = useApiQuery(holdsDef(orgId));
  const holdKeys = [
    queryKeys.orgHolds(orgId),
    queryKeys.org(orgId),
    queryKeys.metrics(),
    queryKeys.lifecycle(),
  ];

  const placeHold = useApiMutation(
    (holdReason: string) =>
      api.admin.orgs[':id'].holds.$post({ param: { id: orgId }, json: { reason: holdReason } }),
    'Could not place retention hold.',
    {
      invalidates: holdKeys,
      onSuccess: () => {
        setReason('');
      },
    },
  );

  const releaseHold = useApiMutation(
    (holdId: string) =>
      api.admin.orgs[':id'].holds[':holdId'].$delete({ param: { id: orgId, holdId } }),
    'Could not release retention hold.',
    { invalidates: holdKeys },
  );

  function submit(event: SyntheticEvent): void {
    event.preventDefault();
    const trimmed = reason.trim();
    if (!trimmed) return;
    placeHold.mutate(trimmed);
  }

  const items = holds.data?.items ?? [];

  return (
    <AdminSection
      title="Retention holds"
      description="Prevent scheduled purge while an investigation, legal review, or export request is active."
    >
      <HoldErrors holds={holds} placeError={placeHold.error} releaseError={releaseHold.error} />
      <PlaceHoldForm
        reason={reason}
        pending={placeHold.isPending}
        onReasonChange={setReason}
        onSubmit={submit}
      />
      <AsyncContent
        loading={holds.isPending}
        empty={items.length === 0}
        skeleton={<ListSkeleton rows={2} />}
        emptyState={
          <Text as="p" token="body-medium" tone="muted">
            No retention holds placed on this organization.
          </Text>
        }
      >
        <Stack gap={2}>
          {items.map((hold) => (
            <RetentionHoldRow
              key={hold.id}
              hold={hold}
              releasing={releaseHold.isPending}
              onRelease={(holdId) => {
                releaseHold.mutate(holdId);
              }}
            />
          ))}
        </Stack>
      </AsyncContent>
    </AdminSection>
  );
}

function HoldErrors({
  holds,
  placeError,
  releaseError,
}: {
  readonly holds: { readonly error: Error | null; readonly refetch: () => Promise<unknown> };
  readonly placeError: Error | null;
  readonly releaseError: Error | null;
}): JSX.Element | null {
  return (
    <>
      {holds.error ? (
        <QueryErrorBanner
          error={holds.error}
          fallback="Could not load retention holds."
          onRetry={() => void holds.refetch()}
        />
      ) : null}
      {placeError ? (
        <QueryErrorBanner error={placeError} fallback="Could not place retention hold." />
      ) : null}
      {releaseError ? (
        <QueryErrorBanner error={releaseError} fallback="Could not release retention hold." />
      ) : null}
    </>
  );
}

function PlaceHoldForm({
  reason,
  pending,
  onReasonChange,
  onSubmit,
}: {
  readonly reason: string;
  readonly pending: boolean;
  readonly onReasonChange: (next: string) => void;
  readonly onSubmit: (event: SyntheticEvent) => void;
}): JSX.Element {
  return (
    <form onSubmit={onSubmit}>
      <Row gap={2} align="end" className="flex-wrap">
        <div className="min-w-64 flex-1">
          <Field label="Reason for hold">
            <Input
              id="org-hold-reason"
              placeholder="Ticket ID or legal reference…"
              value={reason}
              onChange={(event) => {
                onReasonChange(event.target.value);
              }}
            />
          </Field>
        </div>
        <ControlGroup>
          <Button
            type="submit"
            variant="secondary"
            disabled={pending || reason.trim().length === 0}
          >
            {pending ? 'Placing…' : 'Place hold'}
          </Button>
        </ControlGroup>
      </Row>
    </form>
  );
}

function RetentionHoldRow({
  hold,
  releasing,
  onRelease,
}: {
  readonly hold: AdminHoldPage['items'][number];
  readonly releasing: boolean;
  readonly onRelease: (id: string) => void;
}): JSX.Element {
  const active = hold.releasedAt === null;
  return (
    <Surface tone="well" shape="small" pad="comfortable">
      <Row align="center" justify="between" gap={3} className="flex-wrap">
        <Stack gap={1}>
          <Row gap={2} align="center" className="flex-wrap">
            <Text as="p" token="label-large">
              {hold.reason}
            </Text>
            <Badge variant={active ? 'default' : 'secondary'}>
              {active ? 'Active' : 'Released'}
            </Badge>
          </Row>
          <Text as="p" token="body-medium" tone="muted">
            Placed {formatTimestamp(hold.createdAt)}
            {hold.releasedAt ? ` · Released ${formatTimestamp(hold.releasedAt)}` : ''}
          </Text>
        </Stack>
        {active ? (
          <ConfirmButton
            label={releasing ? 'Releasing…' : 'Release hold'}
            disabled={releasing}
            title="Release retention hold?"
            description="Removes this hold. If no other holds remain, lifecycle transitions resume on schedule."
            confirmLabel="Release hold"
            onConfirm={() => {
              onRelease(hold.id);
            }}
          />
        ) : null}
      </Row>
    </Surface>
  );
}
