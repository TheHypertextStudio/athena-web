'use client';

/**
 * Explicit reportable allocations for one Time Record inside `TimeRecordDialog`, delegating
 * non-counting contexts and additional historical intervals to sibling components.
 */
import type { TimeAllocationTargetKind, TimeRecordOut } from '../../lib/contracts/time';
import { EntitySelect } from '@docket/ui/components';
import { Button, FieldError, Input, Select, Surface, Text } from '@docket/ui/primitives';
import { Plus, Trash2 } from '@docket/ui/icons';
import { useEffect, useState, type JSX } from 'react';

import { api } from '@/lib/api';
import { fetchAllOrganizations } from '@/lib/org-collection-pages';
import {
  apiQueryOptions,
  queryKeys,
  STALE,
  unwrap,
  useApiMutation,
  useApiQuery,
} from '@/lib/query';

import { AddIntervalSection, ContextsSection } from './time-record-contexts-intervals';
import { TimeTargetPicker } from './time-target-picker';

interface AllocationRowDraft {
  readonly targetKind: TimeAllocationTargetKind;
  readonly targetId: string;
  readonly organizationId: string;
  readonly basisPoints: number;
}

interface CategoryOption {
  readonly id: string;
  readonly name: string;
}

interface OrgOption {
  readonly id: string;
  readonly name: string;
}

interface TargetOption {
  readonly id: string;
}

interface TimeRecordAllocationsPanelProps {
  readonly record: TimeRecordOut;
  readonly categories: readonly CategoryOption[];
  readonly timezone: string;
}

interface AllocationsSectionProps {
  readonly record: TimeRecordOut;
  readonly categories: readonly CategoryOption[];
  readonly locked: boolean;
}

interface AllocationTargetControlProps {
  readonly row: AllocationRowDraft;
  readonly orgs: readonly OrgOption[];
  readonly categories: readonly CategoryOption[];
  readonly locked: boolean;
  readonly onChange: (next: AllocationRowDraft) => void;
}

interface AllocationDraftRowProps {
  readonly row: AllocationRowDraft;
  readonly orgs: readonly OrgOption[];
  readonly categories: readonly CategoryOption[];
  readonly locked: boolean;
  readonly onChange: (next: AllocationRowDraft) => void;
  readonly onRemove: () => void;
}

function draftsFromRecord(record: TimeRecordOut): AllocationRowDraft[] {
  return record.allocations.map((allocation) => ({
    targetKind: allocation.targetKind,
    targetId: allocation.targetId,
    organizationId: allocation.organizationId ?? record.organizationId ?? '',
    basisPoints: allocation.basisPoints,
  }));
}

/** Coordinates allocations, non-counting contexts, and adding past intervals on a record. */
export function TimeRecordAllocationsPanel({
  record,
  categories,
  timezone,
}: TimeRecordAllocationsPanelProps): JSX.Element {
  const locked = record.status === 'submitted' || record.status === 'superseded';

  return (
    <div className="flex min-w-0 flex-col gap-3">
      <AllocationsSection record={record} categories={categories} locked={locked} />
      <ContextsSection record={record} locked={locked} />
      {locked ? null : <AddIntervalSection recordId={record.id} timezone={timezone} />}
    </div>
  );
}

function buildNextAllocationDraft(
  record: TimeRecordOut,
  orgs: readonly TargetOption[],
  categories: readonly TargetOption[],
  totalBps: number,
  existingCount: number,
): AllocationRowDraft {
  const fallbackOrgId = record.organizationId ?? orgs[0]?.id ?? '';
  const defaultTarget =
    record.taskId !== null
      ? { targetKind: 'task' as const, targetId: record.taskId }
      : fallbackOrgId
        ? { targetKind: 'workspace' as const, targetId: fallbackOrgId }
        : { targetKind: 'category' as const, targetId: categories[0]?.id ?? '' };
  return {
    ...defaultTarget,
    organizationId: fallbackOrgId,
    basisPoints: existingCount === 0 ? 10_000 : Math.max(0, 10_000 - totalBps),
  };
}

function useAllocationsEditor(record: TimeRecordOut, categories: readonly CategoryOption[]) {
  const [rows, setRows] = useState<AllocationRowDraft[]>(() => draftsFromRecord(record));
  const [validationError, setValidationError] = useState<string | null>(null);
  const orgsQ = useApiQuery(
    apiQueryOptions(
      queryKeys.orgs(),
      () => fetchAllOrganizations(api),
      'Could not load workspaces.',
      { staleTime: STALE.static },
    ),
  );
  const orgs = orgsQ.data?.items ?? [];

  useEffect(() => {
    setRows(draftsFromRecord(record));
    setValidationError(null);
  }, [record]);

  const save = useApiMutation({
    mutationFn: (allocations: AllocationRowDraft[]) =>
      unwrap(
        () =>
          api.v1.time.records[':id'].allocations.$put({
            param: { id: record.id },
            json: {
              allocations: allocations.map((row) => ({
                targetKind: row.targetKind,
                targetId: row.targetId.trim(),
                basisPoints: row.basisPoints,
                ...(row.organizationId.trim() ? { organizationId: row.organizationId.trim() } : {}),
              })),
            },
          }),
        'Could not save time allocations.',
      ),
    invalidateKeys: [['me', 'time']],
    onSuccess: () => {
      setValidationError(null);
    },
  });

  const totalBps = rows.reduce((sum, row) => sum + row.basisPoints, 0);

  function addRow(): void {
    setRows((prev) => [
      ...prev,
      buildNextAllocationDraft(record, orgs, categories, totalBps, prev.length),
    ]);
  }

  function submit(): void {
    if (rows.some((row) => row.targetId.trim().length === 0)) {
      setValidationError('Choose what each split counts toward.');
      return;
    }
    if (rows.length > 0 && totalBps !== 10_000) {
      setValidationError('Reportable allocations must sum to 100% (10,000 basis points).');
      return;
    }
    setValidationError(null);
    save.mutate(rows);
  }

  return {
    rows,
    setRows,
    orgs,
    totalBps,
    validationError,
    savePending: save.isPending,
    addRow,
    submit,
  };
}

function AllocationsSection({ record, categories, locked }: AllocationsSectionProps): JSX.Element {
  const editor = useAllocationsEditor(record, categories);

  return (
    <Surface tone="well" shape="small" pad="comfortable" className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div>
          <Text token="title-small">Reportable allocations</Text>
          <Text as="p" token="body-medium" tone="muted">
            Split billable or reportable credit across targets (total{' '}
            {(editor.totalBps / 100).toFixed(0)}%).
          </Text>
        </div>
        {locked ? null : (
          <Button type="button" size="sm" variant="secondary" onClick={editor.addRow}>
            <Plus aria-hidden="true" /> Add split
          </Button>
        )}
      </div>
      {editor.rows.length === 0 ? (
        <Text token="body-medium" tone="muted">
          No explicit allocations set. Add a split before including this session in a report.
        </Text>
      ) : (
        <div className="flex flex-col gap-2">
          {editor.rows.map((row, index) => (
            <AllocationDraftRow
              key={`${row.targetKind}-${String(index)}`}
              row={row}
              orgs={editor.orgs}
              categories={categories}
              locked={locked}
              onChange={(next) => {
                editor.setRows((prev) => prev.map((entry, idx) => (idx === index ? next : entry)));
              }}
              onRemove={() => {
                editor.setRows((prev) => prev.filter((_, idx) => idx !== index));
              }}
            />
          ))}
        </div>
      )}
      {editor.validationError ? <FieldError>{editor.validationError}</FieldError> : null}
      {locked ? null : (
        <div className="flex justify-end">
          <Button type="button" size="sm" onClick={editor.submit} disabled={editor.savePending}>
            {editor.savePending ? 'Saving allocations…' : 'Save allocations'}
          </Button>
        </div>
      )}
    </Surface>
  );
}

function AllocationTargetControl({
  row,
  orgs,
  categories,
  locked,
  onChange,
}: AllocationTargetControlProps): JSX.Element {
  if (row.targetKind === 'workspace' && orgs.length > 0) {
    return (
      <EntitySelect
        aria-label="Allocation workspace"
        disabled={locked}
        value={row.targetId}
        onChange={(next) => {
          onChange({ ...row, targetId: next, organizationId: next });
        }}
        placeholder="Choose workspace…"
        options={orgs.map((org) => ({ value: org.id, label: org.name }))}
      />
    );
  }
  if (row.targetKind === 'category' && categories.length > 0) {
    return (
      <EntitySelect
        aria-label="Allocation category"
        disabled={locked}
        value={row.targetId}
        onChange={(next) => {
          onChange({ ...row, targetId: next });
        }}
        placeholder="Choose category…"
        options={categories.map((cat) => ({ value: cat.id, label: cat.name }))}
      />
    );
  }
  if (row.targetKind === 'task' || row.targetKind === 'project') {
    return (
      <TimeTargetPicker
        aria-label={`Allocation ${row.targetKind}`}
        kind={row.targetKind}
        disabled={locked}
        value={row.targetId}
        onChange={(target) => {
          onChange({ ...row, targetId: target.id, organizationId: target.organizationId });
        }}
      />
    );
  }
  return (
    <Text token="body-medium" tone="muted" className="self-center">
      {row.targetKind === 'category' ? 'No categories yet' : 'No workspaces'}
    </Text>
  );
}

function AllocationDraftRow({
  row,
  orgs,
  categories,
  locked,
  onChange,
  onRemove,
}: AllocationDraftRowProps): JSX.Element {
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[9rem_minmax(0,1fr)_7rem_auto]">
      <Select
        aria-label="Allocation target kind"
        disabled={locked}
        value={row.targetKind}
        onChange={(event) => {
          onChange({
            ...row,
            targetKind: event.target.value as TimeAllocationTargetKind,
            targetId: '',
          });
        }}
      >
        <option value="task">Task</option>
        <option value="project">Project</option>
        <option value="workspace">Workspace</option>
        <option value="category">Category</option>
      </Select>
      <AllocationTargetControl
        row={row}
        orgs={orgs}
        categories={categories}
        locked={locked}
        onChange={onChange}
      />
      <Input
        aria-label="Allocation basis points"
        type="number"
        min={0}
        max={10000}
        step={100}
        disabled={locked}
        value={String(row.basisPoints)}
        onChange={(event) => {
          const parsed = Number.parseInt(event.target.value, 10);
          onChange({ ...row, basisPoints: Number.isNaN(parsed) ? 0 : parsed });
        }}
      />
      {locked ? null : (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-label="Remove allocation"
          onClick={onRemove}
        >
          <Trash2 aria-hidden="true" />
        </Button>
      )}
    </div>
  );
}
