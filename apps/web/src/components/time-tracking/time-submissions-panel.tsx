'use client';

/**
 * Contributor-owned Time Ledger report submissions: select allocated records, submit an immutable
 * recipient-scoped snapshot (`POST /v1/time/submissions`), and inspect snapshots (`GET /v1/time/submissions/:id`).
 */
import { Temporal } from '@js-temporal/polyfill';
import type {
  TimeRecordOut,
  TimeSubmissionMeasure,
  TimeSubmissionOut,
} from '../../lib/contracts/time';
import {
  Badge,
  Button,
  Checkbox,
  Field,
  FieldError,
  Row,
  Select,
  Surface,
  Text,
} from '@docket/ui/primitives';
import { useState, type JSX } from 'react';

import Link from '@/components/docket-link';
import { resolveScheduleTimezone } from '@/components/scheduling';
import { api } from '@/lib/api';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import {
  STALE,
  apiQueryOptions,
  queryKeys,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

import { formatDuration } from './format-duration';

const MEASURES: readonly { readonly value: TimeSubmissionMeasure; readonly label: string }[] = [
  { value: 'human_effort', label: 'Human effort' },
  { value: 'agent_effort', label: 'Agent effort' },
  { value: 'combined_effort', label: 'Combined effort' },
  { value: 'elapsed_delivery', label: 'Elapsed delivery' },
];

interface SubmissionWindowBounds {
  readonly start: string;
  readonly end: string;
}

interface SubmissionOrgOption {
  readonly id: string;
  readonly name: string;
}

interface SubmissionFormControlsProps {
  readonly orgs: readonly SubmissionOrgOption[];
  readonly targetOrgId: string;
  readonly measure: TimeSubmissionMeasure;
  readonly onOrgChange: (orgId: string) => void;
  readonly onMeasureChange: (measure: TimeSubmissionMeasure) => void;
}

interface ReportableRecordPickerProps {
  readonly records: readonly TimeRecordOut[];
  readonly selectedIds: readonly string[];
  readonly onToggle: (id: string) => void;
}

interface SubmissionHistoryListProps {
  readonly submissions: readonly TimeSubmissionOut[];
  readonly inspectedId: string | null;
  readonly onInspect: (id: string) => void;
}

interface SubmissionSnapshotDetailProps {
  readonly id: string;
}

function recentWindowBounds(): SubmissionWindowBounds {
  const end = Temporal.Now.instant();
  const start = end.subtract({ hours: 24 * 30 });
  return { start: start.toString(), end: end.toString() };
}

function useTimeSubmissionQueries(bounds: SubmissionWindowBounds) {
  const orgsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.orgs(),
      () => fetchAllOrganizations(api),
      'Could not load workspaces.',
      {
        staleTime: STALE.static,
      },
    ),
  );
  const timelineQ = useApiQuery(
    apiQueryOptions(
      queryKeys.timeTimeline(`submissions:${bounds.start}:${bounds.end}`),
      () => api.v1.time.timeline.$get({ query: { start: bounds.start, end: bounds.end } }),
      'Could not load recent tracked sessions.',
      { staleTime: STALE.volatile },
    ),
  );
  const submissionsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.timeSubmissions(),
      () => api.v1.time.submissions.$get(),
      'Could not load your submitted reports.',
      { staleTime: STALE.volatile },
    ),
  );
  return { orgsQ, timelineQ, submissionsQ };
}

function useTimeSubmissionsPanelState() {
  const timezone = resolveScheduleTimezone();
  const [bounds] = useState(recentWindowBounds);
  const [organizationId, setOrganizationId] = useState('');
  const [measure, setMeasure] = useState<TimeSubmissionMeasure>('human_effort');
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [inspectedId, setInspectedId] = useState<string | null>(null);
  const [validationError, setValidationError] = useState<string | null>(null);
  const { orgsQ, timelineQ, submissionsQ } = useTimeSubmissionQueries(bounds);

  const orgs = orgsQ.data?.items ?? [];
  const targetOrgId = organizationId !== '' ? organizationId : (orgs[0]?.id ?? '');
  const reportable = (timelineQ.data?.items ?? []).filter(
    (record) =>
      record.status === 'closed' &&
      record.allocations.some((allocation) =>
        targetOrgId ? allocation.organizationId === targetOrgId : true,
      ),
  );

  const submitReport = useApiMutation({
    mutationFn: () =>
      unwrap(
        () =>
          api.v1.time.submissions.$post({
            json: {
              ...(targetOrgId ? { organizationId: targetOrgId } : {}),
              periodStartsAt: bounds.start,
              periodEndsAt: bounds.end,
              timezone,
              measure,
              roundingPolicy: 'none',
              timeRecordIds: selectedIds,
            },
          }),
        'Could not submit time report.',
      ),
    invalidateKeys: [queryKeys.timeSubmissions(), ['me', 'time']],
    onSuccess: (created) => {
      setSelectedIds([]);
      setInspectedId(created.id);
      setValidationError(null);
    },
  });

  function toggleRecord(id: string): void {
    setSelectedIds((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id],
    );
  }

  function submit(): void {
    if (selectedIds.length === 0) {
      setValidationError('Select at least one allocated record to include in the snapshot.');
      return;
    }
    setValidationError(null);
    submitReport.mutate(undefined);
  }

  return {
    orgs,
    targetOrgId,
    setOrganizationId,
    measure,
    setMeasure,
    selectedIds,
    toggleRecord,
    inspectedId,
    setInspectedId,
    validationError,
    reportable,
    submissions: submissionsQ.data?.items ?? [],
    submitPending: submitReport.isPending,
    submit,
  };
}

/** Personal Time Ledger report builder & snapshot inspector. */
export function TimeSubmissionsPanel(): JSX.Element {
  const state = useTimeSubmissionsPanelState();

  return (
    <section aria-label="Time report submissions" className="flex flex-col gap-4 px-4 pb-8 sm:px-6">
      <Surface tone="card" shape="medium" pad="roomy" className="flex flex-col gap-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <Text as="h2" token="title-medium">
              Submit a time report
            </Text>
            <Text as="p" token="body-medium" tone="muted">
              Publish an immutable allocation snapshot to a workspace without exposing your private
              ledger.
            </Text>
          </div>
          {state.targetOrgId ? (
            <Button variant="secondary" size="sm" asChild>
              <Link href={`/orgs/${state.targetOrgId}/time-reports`}>Workspace reports</Link>
            </Button>
          ) : null}
        </div>

        <SubmissionFormControls
          orgs={state.orgs}
          targetOrgId={state.targetOrgId}
          measure={state.measure}
          onOrgChange={state.setOrganizationId}
          onMeasureChange={state.setMeasure}
        />

        <ReportableRecordPicker
          records={state.reportable}
          selectedIds={state.selectedIds}
          onToggle={state.toggleRecord}
        />

        {state.validationError ? <FieldError>{state.validationError}</FieldError> : null}

        <div className="flex justify-end">
          <Button
            type="button"
            disabled={state.submitPending || state.reportable.length === 0}
            onClick={state.submit}
          >
            {state.submitPending ? 'Submitting…' : 'Submit time report'}
          </Button>
        </div>
      </Surface>

      <SubmissionHistoryList
        submissions={state.submissions}
        inspectedId={state.inspectedId}
        onInspect={(id) => {
          state.setInspectedId((current) => (current === id ? null : id));
        }}
      />
    </section>
  );
}

function SubmissionFormControls({
  orgs,
  targetOrgId,
  measure,
  onOrgChange,
  onMeasureChange,
}: SubmissionFormControlsProps): JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <Field label="Recipient workspace">
        <Select
          aria-label="Recipient workspace"
          value={targetOrgId}
          onChange={(event) => {
            onOrgChange(event.target.value);
          }}
        >
          {orgs.length === 0 ? <option value="">No workspace available</option> : null}
          {orgs.map((org) => (
            <option key={org.id} value={org.id}>
              {org.name}
            </option>
          ))}
        </Select>
      </Field>
      <Field label="Reported measure">
        <Select
          aria-label="Reported measure"
          value={measure}
          onChange={(event) => {
            onMeasureChange(event.target.value as TimeSubmissionMeasure);
          }}
        >
          {MEASURES.map((entry) => (
            <option key={entry.value} value={entry.value}>
              {entry.label}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  );
}

function ReportableRecordPicker({
  records,
  selectedIds,
  onToggle,
}: ReportableRecordPickerProps): JSX.Element {
  if (records.length === 0) {
    return (
      <Text token="body-medium" tone="muted">
        No closed sessions in the past 30 days have explicit allocations for this workspace yet.
        Open any closed session above to add reportable splits.
      </Text>
    );
  }
  return (
    <Surface tone="well" shape="small" pad="comfortable" className="flex flex-col gap-2">
      {records.map((record) => {
        const checked = selectedIds.includes(record.id);
        return (
          <label key={record.id} className="flex cursor-pointer items-center justify-between gap-3">
            <span className="flex items-center gap-2">
              <Checkbox
                checked={checked}
                onChange={() => {
                  onToggle(record.id);
                }}
              />
              <Text token="body-medium">{record.title.trim() || 'Untitled session'}</Text>
            </span>
            <Text token="body-medium" tone="muted" numeric>
              {formatDuration(record.measures.humanEffortMs)}
            </Text>
          </label>
        );
      })}
    </Surface>
  );
}

function SubmissionHistoryList({
  submissions,
  inspectedId,
  onInspect,
}: SubmissionHistoryListProps): JSX.Element {
  if (submissions.length === 0) {
    return (
      <Text token="body-medium" tone="muted">
        No time reports submitted yet.
      </Text>
    );
  }
  return (
    <Surface tone="card" shape="medium" pad="roomy" className="flex flex-col gap-3">
      <Text as="h3" token="title-small">
        Submitted snapshots
      </Text>
      {submissions.map((submission) => (
        <div key={submission.id} className="flex flex-col gap-2">
          <Surface tone="well" shape="small" pad="comfortable">
            <Row align="center" justify="between" gap={3} className="flex-wrap">
              <div className="flex flex-wrap items-center gap-2">
                <Text token="label-large">{submission.measure.replaceAll('_', ' ')}</Text>
                <Badge variant="secondary">{submission.status}</Badge>
                <Text token="body-medium" tone="muted">
                  {submission.items.length} line item{submission.items.length === 1 ? '' : 's'} ·{' '}
                  {new Date(submission.submittedAt ?? submission.createdAt).toLocaleDateString()}
                </Text>
              </div>
              <Button
                type="button"
                size="sm"
                variant="secondary"
                onClick={() => {
                  onInspect(submission.id);
                }}
              >
                {inspectedId === submission.id ? 'Hide detail' : 'Inspect'}
              </Button>
            </Row>
            {inspectedId === submission.id ? <SubmissionSnapshotDetail id={submission.id} /> : null}
          </Surface>
        </div>
      ))}
    </Surface>
  );
}

function SubmissionSnapshotDetail({ id }: SubmissionSnapshotDetailProps): JSX.Element {
  const detailQ = useApiQuery(
    apiQueryOptions(
      queryKeys.timeSubmission(id),
      () => api.v1.time.submissions[':id'].$get({ param: { id } }),
      'Could not load submission snapshot.',
      { staleTime: STALE.static },
    ),
  );
  if (detailQ.isPending) {
    return (
      <Text token="body-medium" tone="muted" className="mt-2 block">
        Loading snapshot…
      </Text>
    );
  }
  const items = detailQ.data?.items ?? [];
  return (
    <ul className="mt-2 flex flex-col gap-1">
      {items.map((item) => (
        <li key={item.id} className="flex items-center justify-between gap-2">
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
  );
}
