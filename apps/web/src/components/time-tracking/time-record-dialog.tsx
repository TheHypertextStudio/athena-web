'use client';

/** Read and safely repair one personal Time Ledger record without turning its list row into a form. */
import { Temporal } from '@js-temporal/polyfill';
import type { TimeRecordOut } from '../../lib/contracts/time';
import { EntitySelect } from '@docket/ui/components';
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  FieldError,
  Input,
  Surface,
  Text,
} from '@docket/ui/primitives';
import { Trash2 } from '@docket/ui/icons';
import { useEffect, useState, type JSX } from 'react';

import { CalendarTimeField } from '@/components/calendar/calendar-time-field';
import {
  fromLocalInputValue,
  localInputOccurrenceForInstant,
  localInputResolutionError,
  type LocalInputOccurrence,
} from '@/components/calendar/datetime-input';
import Link from '@/components/docket-link';
import { api } from '@/lib/api';
import { unwrap, useApiMutation } from '@/lib/query';

import { formatDuration } from './format-duration';
import { TimeRecordAllocationsPanel } from './time-record-allocations';

/** Time category option displayed inside {@link TimeRecordDialog}. */
export interface TimeRecordCategoryOption {
  id: string;
  name: string;
}

/** Props for {@link TimeRecordDialog}. */
export interface TimeRecordDialogProps {
  readonly record: TimeRecordOut | null;
  readonly timezone: string;
  readonly categories: readonly TimeRecordCategoryOption[];
  readonly onOpenChange: (open: boolean) => void;
}

interface RecordPatchInput {
  readonly title: string;
  readonly categoryId: string | null;
}

interface IntervalRepairInput {
  readonly intervalId: string;
  readonly startsAt: string;
  readonly endsAt: string;
}

interface ConfirmRecordRemovalPanelProps {
  readonly pending: boolean;
  readonly onKeep: () => void;
  readonly onConfirm: () => void;
}

function wallTime(instant: string, timezone: string): string {
  return Temporal.Instant.from(instant)
    .toZonedDateTimeISO(timezone)
    .toPlainDateTime()
    .toString()
    .slice(0, 16);
}

/** Show interval evidence and expose only the repair operations the record policy permits. */
export function TimeRecordDialog({
  record,
  timezone,
  categories,
  onOpenChange,
}: TimeRecordDialogProps): JSX.Element {
  const [editingIntervalId, setEditingIntervalId] = useState<string | null>(null);
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [startOccurrence, setStartOccurrence] = useState<LocalInputOccurrence | null>(null);
  const [endOccurrence, setEndOccurrence] = useState<LocalInputOccurrence | null>(null);
  const [title, setTitle] = useState('');
  const [categoryId, setCategoryId] = useState('');
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [repairError, setRepairError] = useState<string | null>(null);
  useEffect(() => {
    setEditingIntervalId(null);
    setTitle(record?.title ?? '');
    setCategoryId(record?.categoryId ?? '');
    setStartOccurrence(null);
    setEndOccurrence(null);
    setConfirmingRemoval(false);
    setNameError(null);
    setRepairError(null);
  }, [record?.id]);
  const updateRecord = useApiMutation({
    mutationFn: async (input: RecordPatchInput) => {
      if (!record) throw new Error('Time record is unavailable.');
      return unwrap(
        () => api.v1.time.records[':id'].$patch({ param: { id: record.id }, json: input }),
        'Could not save this time record.',
      );
    },
    invalidateKeys: [['me', 'time']],
  });
  const repair = useApiMutation({
    mutationFn: async (input: IntervalRepairInput) => {
      if (!record) throw new Error('Time record is unavailable.');
      return unwrap(
        () =>
          api.v1.time.records[':id'].intervals[':intervalId'].$patch({
            param: { id: record.id, intervalId: input.intervalId },
            json: { startsAt: input.startsAt, endsAt: input.endsAt },
          }),
        'Could not repair this interval.',
      );
    },
    invalidateKeys: [['me', 'time']],
  });
  const remove = useApiMutation({
    mutationFn: async () => {
      if (!record) throw new Error('Time record is unavailable.');
      return unwrap(
        () => api.v1.time.records[':id'].$delete({ param: { id: record.id } }),
        'Could not remove this time record.',
      );
    },
    invalidateKeys: [['me', 'time']],
  });
  if (!record) return <Dialog open={false} onOpenChange={onOpenChange} />;
  const repairableRecord =
    record.status === 'closed' &&
    (record.captureSource === 'manual' || record.captureSource === 'reconstructed');
  const repairableIntervals = record.intervals.filter(
    (interval) =>
      interval.supersededById === null &&
      interval.actorKind === 'human' &&
      interval.endedAt !== null &&
      (interval.source === 'manual_entry' || interval.source === 'reconstructed_entry'),
  );

  function beginRepair(interval: (typeof repairableIntervals)[number]): void {
    setEditingIntervalId(interval.id);
    setStartsAt(wallTime(interval.startedAt, timezone));
    setEndsAt(wallTime(interval.endedAt ?? interval.startedAt, timezone));
    setStartOccurrence(localInputOccurrenceForInstant(interval.startedAt, timezone));
    setEndOccurrence(
      interval.endedAt ? localInputOccurrenceForInstant(interval.endedAt, timezone) : null,
    );
    setRepairError(null);
  }
  function saveRepair(): void {
    const startError = localInputResolutionError(startsAt, timezone, startOccurrence, 'start');
    const endError = localInputResolutionError(endsAt, timezone, endOccurrence, 'end');
    const start = fromLocalInputValue(startsAt, timezone, startOccurrence);
    const end = fromLocalInputValue(endsAt, timezone, endOccurrence);
    if (
      !editingIntervalId ||
      startError ||
      endError ||
      !start ||
      !end ||
      Temporal.Instant.compare(Temporal.Instant.from(end), Temporal.Instant.from(start)) <= 0
    ) {
      setRepairError(startError ?? endError ?? 'Choose an end time after the start time.');
      return;
    }
    repair.mutate(
      { intervalId: editingIntervalId, startsAt: start, endsAt: end },
      {
        onSuccess: () => {
          setEditingIntervalId(null);
          setRepairError(null);
        },
      },
    );
  }
  function saveRecord(): void {
    const trimmed = title.trim();
    if (!trimmed) {
      setNameError('Give this session a name.');
      return;
    }
    setNameError(null);
    updateRecord.mutate(
      { title: trimmed, categoryId: categoryId || null },
      {
        onSuccess: () => {
          onOpenChange(false);
        },
      },
    );
  }
  function removeRecord(): void {
    remove.mutate(undefined, {
      onSuccess: () => {
        onOpenChange(false);
      },
    });
  }

  return (
    <Dialog open onOpenChange={onOpenChange}>
      <DialogContent presentation={{ kind: 'centered', size: 'large', height: 'tall' }}>
        <DialogHeader>
          <DialogTitle>{record.title.trim() || 'Unnamed session'}</DialogTitle>
          <DialogDescription>
            {formatDuration(record.measures.humanEffortMs)} human effort.{' '}
            {repairableRecord
              ? 'You can correct manual intervals below.'
              : 'You can update session details, but these recorded intervals are read-only.'}
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-3">
          <Surface
            tone="card"
            shape="medium"
            pad="roomy"
            className="grid grid-cols-1 gap-3 sm:grid-cols-2"
          >
            <Field label="Session name" {...(nameError ? { error: nameError } : {})}>
              <Input
                value={title}
                aria-invalid={nameError !== null}
                onChange={(event) => {
                  setTitle(event.target.value);
                  setNameError(null);
                }}
              />
            </Field>
            <Field label="Category">
              <EntitySelect
                value={categoryId}
                onChange={setCategoryId}
                clearLabel="No category"
                options={categories.map((category) => ({
                  value: category.id,
                  label: category.name,
                }))}
              />
            </Field>
            {record.taskId && record.organizationId ? (
              <Link
                href={`/orgs/${record.organizationId}/tasks/${record.taskId}`}
                className="text-primary text-body-medium hover:underline sm:col-span-2"
              >
                Open linked task
              </Link>
            ) : (
              <Text token="body-medium" tone="muted" className="sm:col-span-2">
                This session has no linked task.
              </Text>
            )}
          </Surface>
          {record.intervals
            .filter((interval) => interval.supersededById === null)
            .map((interval) => (
              <Surface
                key={interval.id}
                tone="card"
                shape="medium"
                pad="roomy"
                className="flex min-w-0 flex-col gap-3"
              >
                <div className="flex min-w-0 items-center justify-between gap-3">
                  <Text token="body-medium">
                    {interval.actorKind === 'agent' ? 'Agent interval' : 'Human interval'}
                  </Text>
                  <Text token="body-medium" tone="muted" numeric>
                    {interval.endedAt
                      ? formatDuration(
                          Date.parse(interval.endedAt) - Date.parse(interval.startedAt),
                        )
                      : 'In progress'}
                  </Text>
                </div>
                {editingIntervalId === interval.id ? (
                  <div className="flex flex-col gap-2">
                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <CalendarTimeField
                        label="Started"
                        value={startsAt}
                        displayTimezone={timezone}
                        occurrence={startOccurrence}
                        onValueChange={(value) => {
                          setStartsAt(value);
                          setStartOccurrence(null);
                        }}
                        onOccurrenceChange={setStartOccurrence}
                      />
                      <CalendarTimeField
                        label="Ended"
                        value={endsAt}
                        displayTimezone={timezone}
                        occurrence={endOccurrence}
                        onValueChange={(value) => {
                          setEndsAt(value);
                          setEndOccurrence(null);
                        }}
                        onOccurrenceChange={setEndOccurrence}
                      />
                    </div>
                    {repairError ? <FieldError>{repairError}</FieldError> : null}
                  </div>
                ) : (
                  <Text token="body-medium" tone="muted">
                    {new Date(interval.startedAt).toLocaleString(undefined, { timeZone: timezone })}
                    {interval.endedAt
                      ? ` – ${new Date(interval.endedAt).toLocaleTimeString(undefined, { timeZone: timezone })}`
                      : ''}
                  </Text>
                )}
                {repairableIntervals.some((candidate) => candidate.id === interval.id) ? (
                  editingIntervalId === interval.id ? (
                    <div className="flex gap-2">
                      <Button size="sm" onClick={saveRepair} disabled={repair.isPending}>
                        {repair.isPending ? 'Saving…' : 'Save correction'}
                      </Button>
                      <Button
                        size="sm"
                        variant="ghost"
                        onClick={() => {
                          setEditingIntervalId(null);
                        }}
                      >
                        Cancel
                      </Button>
                    </div>
                  ) : (
                    <Button
                      size="sm"
                      variant="secondary"
                      onClick={() => {
                        beginRepair(interval);
                      }}
                    >
                      Correct times
                    </Button>
                  )
                ) : null}
              </Surface>
            ))}
          <TimeRecordAllocationsPanel record={record} categories={categories} timezone={timezone} />
          {confirmingRemoval && (
            <ConfirmRecordRemovalPanel
              pending={remove.isPending}
              onKeep={() => {
                setConfirmingRemoval(false);
              }}
              onConfirm={removeRecord}
            />
          )}
        </DialogBody>
        <DialogFooter>
          <Button variant="secondary" onClick={saveRecord} disabled={updateRecord.isPending}>
            {updateRecord.isPending ? 'Saving…' : 'Save details'}
          </Button>
          {repairableRecord ? (
            <Button
              variant="ghost-destructive"
              onClick={() => {
                setConfirmingRemoval(true);
              }}
              disabled={remove.isPending}
            >
              <Trash2 aria-hidden="true" /> Remove time
            </Button>
          ) : null}
          <Button
            variant="secondary"
            onClick={() => {
              onOpenChange(false);
            }}
          >
            Done
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function ConfirmRecordRemovalPanel({
  pending,
  onKeep,
  onConfirm,
}: ConfirmRecordRemovalPanelProps): JSX.Element {
  return (
    <Surface tone="floating" shape="medium" pad="roomy" className="flex flex-col gap-3">
      <Text token="body-medium">Remove this time from your personal history?</Text>
      <Text token="body-medium" tone="muted">
        Athena keeps the audit record, but this entry will no longer appear in your ledger.
      </Text>
      <div className="flex flex-wrap gap-2">
        <Button variant="secondary" onClick={onKeep}>
          Keep time
        </Button>
        <Button variant="destructive" onClick={onConfirm} disabled={pending}>
          {pending ? 'Removing…' : 'Remove time'}
        </Button>
      </div>
    </Surface>
  );
}
