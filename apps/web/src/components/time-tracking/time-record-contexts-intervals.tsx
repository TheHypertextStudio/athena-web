'use client';

/**
 * Non-counting context attachments and additional historical intervals for one Time Record.
 */
import type { CanonicalEntityKind } from '@docket/connections/event-contract';
import { Temporal } from '@js-temporal/polyfill';
import type { TimeContextRole, TimeRecordOut } from '../../lib/contracts/time';
import { Button, Field, FieldError, Input, Select, Surface, Text } from '@docket/ui/primitives';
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
import { unwrap, useApiMutation } from '@/lib/query';

const CONTEXT_ROLES: readonly { readonly value: TimeContextRole; readonly label: string }[] = [
  { value: 'related', label: 'Related work' },
  { value: 'primary', label: 'Primary focus' },
  { value: 'calendar_context', label: 'Calendar block' },
  { value: 'planning_context', label: 'Planning context' },
  { value: 'agent_context', label: 'Agent run' },
];

const CONTEXT_KINDS: readonly { readonly value: CanonicalEntityKind; readonly label: string }[] = [
  { value: 'work_item', label: 'Task' },
  { value: 'project', label: 'Project' },
  { value: 'program', label: 'Program' },
  { value: 'initiative', label: 'Initiative' },
  { value: 'cycle', label: 'Cycle' },
  { value: 'calendar_event', label: 'Calendar item' },
];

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
  readonly externalId: string;
  readonly pending: boolean;
  readonly onRoleChange: (role: TimeContextRole) => void;
  readonly onKindChange: (kind: CanonicalEntityKind) => void;
  readonly onExternalIdChange: (id: string) => void;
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
  const [externalId, setExternalId] = useState('');
  const [label, setLabel] = useState('');

  const addContext = useApiMutation({
    mutationFn: () =>
      unwrap(
        () =>
          api.v1.time.records[':id'].contexts.$post({
            param: { id: record.id },
            json: {
              role,
              entityRef: {
                kind,
                source: 'docket',
                externalId: externalId.trim(),
                title: label.trim() || null,
                url: null,
                docketEntityId: externalId.trim(),
              },
              ...(record.organizationId ? { organizationId: record.organizationId } : {}),
            },
          }),
        'Could not attach context.',
      ),
    invalidateKeys: [['me', 'time']],
    onSuccess: () => {
      setExternalId('');
      setLabel('');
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
          externalId={externalId}
          pending={addContext.isPending}
          onRoleChange={setRole}
          onKindChange={setKind}
          onExternalIdChange={(value) => {
            setExternalId(value);
            if (!label) setLabel(value);
          }}
          onAttach={() => {
            addContext.mutate(undefined);
          }}
        />
      )}
    </Surface>
  );
}

function ContextAttachRow({
  role,
  kind,
  externalId,
  pending,
  onRoleChange,
  onKindChange,
  onExternalIdChange,
  onAttach,
}: ContextAttachRowProps): JSX.Element {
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
      <Input
        aria-label="Context target ID"
        placeholder="Entity ID (and optional label)"
        value={externalId}
        onChange={(event) => {
          onExternalIdChange(event.target.value);
        }}
      />
      <Button
        type="button"
        size="sm"
        variant="secondary"
        disabled={pending || externalId.trim().length === 0}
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
