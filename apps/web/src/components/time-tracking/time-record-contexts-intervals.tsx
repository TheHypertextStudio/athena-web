'use client';

/**
 * Non-counting context attachments and additional historical intervals for one Time Record.
 */
import type { CanonicalEntityKind } from '@docket/connections/event-contract';
import { Temporal } from '@js-temporal/polyfill';
import type { TimeContextRole, TimeRecordOut } from '../../lib/contracts/time';
import { EntitySelect } from '@docket/ui/components';
import { Button, Field, FieldError, Select, Surface, Text } from '@docket/ui/primitives';
import { Plus, Trash2 } from '@docket/ui/icons';
import { useEffect, useState, type JSX } from 'react';

import { CalendarTimeField } from '@/components/calendar/calendar-time-field';
import {
  fromLocalInputValue,
  localInputOccurrenceForInstant,
  localInputResolutionError,
  type LocalInputOccurrence,
} from '@/components/calendar/datetime-input';
import { api } from '@/lib/api';
import { calendarItemsDef } from '@/components/calendar/calendar-data';
import { unwrap, useApiMutation, useApiQuery } from '@/lib/query';

import { type TimeTargetKind, TimeTargetPicker } from './time-target-picker';

const CONTEXT_ROLES: readonly { readonly value: TimeContextRole; readonly label: string }[] = [
  { value: 'related', label: 'Related work' },
  { value: 'primary', label: 'Primary focus' },
  { value: 'calendar_context', label: 'Calendar block' },
  { value: 'planning_context', label: 'Planning context' },
  { value: 'agent_context', label: 'Agent run' },
];

/** How far either side of a session its calendar items are offered. */
const CALENDAR_REACH = Temporal.Duration.from({ hours: 24 * 14 });

interface ContextKind {
  readonly value: CanonicalEntityKind;
  readonly label: string;
  /** The workspace work this kind searches, absent for calendar items. */
  readonly target?: TimeTargetKind;
}

const CONTEXT_KINDS: readonly ContextKind[] = [
  { value: 'work_item', label: 'Task', target: 'task' },
  { value: 'project', label: 'Project', target: 'project' },
  { value: 'program', label: 'Program', target: 'program' },
  { value: 'initiative', label: 'Initiative', target: 'initiative' },
  { value: 'cycle', label: 'Cycle', target: 'cycle' },
  { value: 'calendar_event', label: 'Calendar item' },
];

/** The entity a person picked to link, before it is attached. */
interface ContextChoice {
  readonly id: string;
  readonly title: string;
}

interface CalendarItemPickerProps {
  readonly startedAt: string;
  readonly value: string;
  readonly onChange: (choice: ContextChoice) => void;
}

interface ContextListProps {
  readonly contexts: TimeRecordOut['contexts'];
  readonly locked: boolean;
  readonly removePending: boolean;
  readonly onRemove: (contextId: string) => void;
}

interface ContextsSectionProps {
  readonly record: TimeRecordOut;
  readonly locked: boolean;
}

interface ContextAttachRowProps {
  readonly role: TimeContextRole;
  readonly kind: CanonicalEntityKind;
  readonly record: TimeRecordOut;
  readonly choice: ContextChoice | null;
  readonly pending: boolean;
  readonly onRoleChange: (role: TimeContextRole) => void;
  readonly onKindChange: (kind: CanonicalEntityKind) => void;
  readonly onChoose: (choice: ContextChoice) => void;
  readonly onAttach: () => void;
}

interface AddIntervalSectionProps {
  readonly recordId: string;
  readonly timezone: string;
}

interface AddIntervalFormProps {
  readonly recordId: string;
  readonly timezone: string;
  readonly onClose: () => void;
}

interface IntervalCreateInput {
  readonly startsAt: string;
  readonly endsAt: string;
}

function ContextList({ contexts, locked, removePending, onRemove }: ContextListProps): JSX.Element {
  if (contexts.length === 0) {
    return (
      <Text token="body-medium" tone="muted">
        No extra non-counting context linked.
      </Text>
    );
  }
  return (
    <ul className="flex flex-col gap-1.5">
      {contexts.map((ctx) => (
        <li key={ctx.id} className="flex items-center justify-between gap-2">
          <Text token="body-medium">
            {ctx.role.replaceAll('_', ' ')} · {ctx.entityRef.title ?? ctx.entityRef.externalId}
          </Text>
          {locked ? null : (
            <Button
              type="button"
              size="sm"
              variant="ghost"
              aria-label="Remove context"
              disabled={removePending}
              onClick={() => {
                onRemove(ctx.id);
              }}
            >
              <Trash2 aria-hidden="true" />
            </Button>
          )}
        </li>
      ))}
    </ul>
  );
}

/** Attach and remove non-counting context entities linked to a Time Record. */
export function ContextsSection({ record, locked }: ContextsSectionProps): JSX.Element {
  const [role, setRole] = useState<TimeContextRole>('related');
  const [kind, setKind] = useState<CanonicalEntityKind>('work_item');
  const [choice, setChoice] = useState<ContextChoice | null>(null);

  const addContext = useApiMutation({
    mutationFn: (chosen: ContextChoice) =>
      unwrap(
        () =>
          api.v1.time.records[':id'].contexts.$post({
            param: { id: record.id },
            json: {
              role,
              entityRef: {
                kind,
                source: 'docket',
                externalId: chosen.id,
                title: chosen.title,
                url: null,
                docketEntityId: chosen.id,
              },
              ...(record.organizationId ? { organizationId: record.organizationId } : {}),
            },
          }),
        'Could not attach context.',
      ),
    invalidateKeys: [['me', 'time']],
    onSuccess: () => {
      setChoice(null);
    },
  });

  const removeContext = useApiMutation({
    mutationFn: (contextId: string) =>
      unwrap(
        () =>
          api.v1.time.records[':id'].contexts[':contextId'].$delete({
            param: { id: record.id, contextId },
          }),
        'Could not remove context.',
      ),
    invalidateKeys: [['me', 'time']],
  });

  return (
    <Surface tone="well" shape="small" pad="comfortable" className="flex flex-col gap-3">
      <Text token="title-small">Linked context</Text>
      <ContextList
        contexts={record.contexts}
        locked={locked}
        removePending={removeContext.isPending}
        onRemove={(id) => {
          removeContext.mutate(id);
        }}
      />
      {locked ? null : (
        <ContextAttachRow
          role={role}
          kind={kind}
          record={record}
          choice={choice}
          pending={addContext.isPending}
          onRoleChange={setRole}
          onKindChange={(next) => {
            setKind(next);
            setChoice(null);
          }}
          onChoose={setChoice}
          onAttach={() => {
            if (choice) addContext.mutate(choice);
          }}
        />
      )}
    </Surface>
  );
}

/** Search the calendar items around a session. */
function CalendarItemPicker({ startedAt, value, onChange }: CalendarItemPickerProps): JSX.Element {
  const start = Temporal.Instant.from(startedAt);
  const itemsQ = useApiQuery(
    calendarItemsDef(
      start.subtract(CALENDAR_REACH).toString(),
      start.add(CALENDAR_REACH).toString(),
    ),
  );
  const items = itemsQ.data?.items ?? [];
  return (
    <EntitySelect
      aria-label="Linked calendar item"
      value={value}
      placeholder="Choose a calendar item…"
      searchPlaceholder="Find a calendar item…"
      idleText="Nothing on the calendar within two weeks of this session"
      loading={itemsQ.isPending}
      options={items.map((item) => ({
        value: item.id,
        label: item.title,
        hint: item.startsAt ? shortDay(item.startsAt) : undefined,
      }))}
      onChange={(id) => {
        const item = items.find((candidate) => candidate.id === id);
        if (item) onChange({ id: item.id, title: item.title });
      }}
    />
  );
}

/** A calendar item's day, such as "Dec 18", which tells repeats of one event apart. */
function shortDay(instant: string): string {
  return new Date(instant).toLocaleDateString(undefined, { month: 'short', day: 'numeric' });
}

function ContextAttachRow({
  role,
  kind,
  record,
  choice,
  pending,
  onRoleChange,
  onKindChange,
  onChoose,
  onAttach,
}: ContextAttachRowProps): JSX.Element {
  const target = CONTEXT_KINDS.find((entry) => entry.value === kind)?.target;
  return (
    <div className="grid grid-cols-1 gap-2 sm:grid-cols-[8rem_8rem_minmax(0,1fr)_auto]">
      <Select
        aria-label="Context role"
        value={role}
        onChange={(event) => {
          onRoleChange(event.target.value as TimeContextRole);
        }}
      >
        {CONTEXT_ROLES.map((entry) => (
          <option key={entry.value} value={entry.value}>
            {entry.label}
          </option>
        ))}
      </Select>
      <Select
        aria-label="Context entity type"
        value={kind}
        onChange={(event) => {
          onKindChange(event.target.value as CanonicalEntityKind);
        }}
      >
        {CONTEXT_KINDS.map((entry) => (
          <option key={entry.value} value={entry.value}>
            {entry.label}
          </option>
        ))}
      </Select>
      {target ? (
        <TimeTargetPicker
          aria-label="Linked work"
          kind={target}
          organizationId={record.organizationId}
          value={choice?.id ?? ''}
          onChange={onChoose}
        />
      ) : (
        <CalendarItemPicker
          startedAt={record.startedAt ?? record.createdAt}
          value={choice?.id ?? ''}
          onChange={onChoose}
        />
      )}
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={pending || choice === null}
        onClick={onAttach}
      >
        Attach
      </Button>
    </div>
  );
}

function useHistoricalIntervalDraft(recordId: string, timezone: string) {
  const [startsAt, setStartsAt] = useState('');
  const [endsAt, setEndsAt] = useState('');
  const [startOccurrence, setStartOccurrence] = useState<LocalInputOccurrence | null>(null);
  const [endOccurrence, setEndOccurrence] = useState<LocalInputOccurrence | null>(null);

  useEffect(() => {
    const now = Temporal.Now.instant().toZonedDateTimeISO(timezone).toPlainDateTime();
    const isoNow = Temporal.Now.instant().toString();
    setEndsAt(now.toString().slice(0, 16));
    setStartsAt(now.subtract({ minutes: 30 }).toString().slice(0, 16));
    setStartOccurrence(localInputOccurrenceForInstant(isoNow, timezone));
    setEndOccurrence(localInputOccurrenceForInstant(isoNow, timezone));
  }, [recordId, timezone]);

  return {
    startsAt,
    setStartsAt,
    endsAt,
    setEndsAt,
    startOccurrence,
    setStartOccurrence,
    endOccurrence,
    setEndOccurrence,
  };
}

/** Add a completed historical interval to an editable Time Record. */
export function AddIntervalSection({ recordId, timezone }: AddIntervalSectionProps): JSX.Element {
  const [open, setOpen] = useState(false);

  if (!open) {
    return (
      <div className="flex justify-start">
        <Button
          type="button"
          size="sm"
          variant="ghost"
          onClick={() => {
            setOpen(true);
          }}
        >
          <Plus aria-hidden="true" /> Add another interval
        </Button>
      </div>
    );
  }

  return (
    <AddIntervalForm
      recordId={recordId}
      timezone={timezone}
      onClose={() => {
        setOpen(false);
      }}
    />
  );
}

function validateIntervalRange(
  draft: ReturnType<typeof useHistoricalIntervalDraft>,
  timezone: string,
):
  | { readonly ok: true; readonly startsAt: string; readonly endsAt: string }
  | { readonly ok: false; readonly error: string } {
  const startErr = localInputResolutionError(
    draft.startsAt,
    timezone,
    draft.startOccurrence,
    'start',
  );
  const endErr = localInputResolutionError(draft.endsAt, timezone, draft.endOccurrence, 'end');
  const start = fromLocalInputValue(draft.startsAt, timezone, draft.startOccurrence);
  const end = fromLocalInputValue(draft.endsAt, timezone, draft.endOccurrence);
  if (startErr || endErr || !start || !end) {
    return { ok: false, error: startErr ?? endErr ?? 'Choose valid start and end times.' };
  }
  if (Temporal.Instant.compare(Temporal.Instant.from(end), Temporal.Instant.from(start)) <= 0) {
    return { ok: false, error: 'Choose an end time after the start time.' };
  }
  return { ok: true, startsAt: start, endsAt: end };
}

function AddIntervalForm({ recordId, timezone, onClose }: AddIntervalFormProps): JSX.Element {
  const [error, setError] = useState<string | null>(null);
  const draft = useHistoricalIntervalDraft(recordId, timezone);

  const addInterval = useApiMutation({
    mutationFn: (input: IntervalCreateInput) =>
      unwrap(
        () =>
          api.v1.time.records[':id'].intervals.$post({
            param: { id: recordId },
            json: { ...input, source: 'manual_entry' },
          }),
        'Could not add historical interval.',
      ),
    invalidateKeys: [['me', 'time']],
    onSuccess: () => {
      onClose();
      setError(null);
    },
  });

  function submit(): void {
    const result = validateIntervalRange(draft, timezone);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    setError(null);
    addInterval.mutate({ startsAt: result.startsAt, endsAt: result.endsAt });
  }

  return (
    <Surface tone="well" shape="small" pad="comfortable" className="flex flex-col gap-3">
      <Text token="title-small">Add historical interval</Text>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <Field label="Start">
          <CalendarTimeField
            label="Start"
            value={draft.startsAt}
            displayTimezone={timezone}
            occurrence={draft.startOccurrence}
            onValueChange={(v) => {
              draft.setStartsAt(v);
              draft.setStartOccurrence(null);
            }}
            onOccurrenceChange={draft.setStartOccurrence}
          />
        </Field>
        <Field label="End">
          <CalendarTimeField
            label="End"
            value={draft.endsAt}
            displayTimezone={timezone}
            occurrence={draft.endOccurrence}
            onValueChange={(v) => {
              draft.setEndsAt(v);
              draft.setEndOccurrence(null);
            }}
            onOccurrenceChange={draft.setEndOccurrence}
          />
        </Field>
      </div>
      {error ? <FieldError>{error}</FieldError> : null}
      <div className="flex gap-2">
        <Button type="button" size="sm" onClick={submit} disabled={addInterval.isPending}>
          {addInterval.isPending ? 'Adding…' : 'Add interval'}
        </Button>
        <Button type="button" size="sm" variant="ghost" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Surface>
  );
}
