'use client';

import type { DailyPlanSession, DailyPlanSnapshot } from '@docket/planning/daily-plan-flow';
import { instantAt } from '@docket/planning/zoned-time';
import { EntitySelect } from '@docket/ui/components';
import {
  Button,
  Checkbox,
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogBody,
  DialogFooter,
  Input,
} from '@docket/ui/primitives';
import { useId, useState, type JSX } from 'react';
import { clockValue, type EventBlock } from './daily-planning-agenda';
import { unplacedMinutes } from './daily-planning-model';
import { newSessionSlot } from './daily-planning-session-defaults';

interface SessionEditorActualEntry {
  taskId: string | null;
  recordedMinutes: number;
}

interface SessionEditorTarget {
  taskId: string;
  sessionId?: string;
}

interface SessionEditorProps {
  readonly actual?: readonly SessionEditorActualEntry[];
  readonly date: string;
  readonly timezone: string;
  readonly earliestAt: string;
  readonly events: readonly EventBlock[];
  readonly draft: DailyPlanSnapshot;
  readonly editing: SessionEditorTarget;
  readonly names: ReadonlyMap<string, string>;
  readonly onCancel: () => void;
  readonly onSave: (session: DailyPlanSession) => void;
  readonly onRemove: (id: string) => void;
}

function initialValues(props: SessionEditorProps) {
  const existing = props.draft.sessions.find((session) => session.id === props.editing.sessionId);
  const minutes = Math.max(
    1,
    Math.min(
      60,
      unplacedMinutes(
        props.draft,
        props.editing.taskId,
        props.actual ?? [],
        Date.parse(props.earliestAt),
      ),
    ),
  );
  const firstSlot = newSessionSlot(props.earliestAt, props.draft.finishAt, minutes, [
    ...props.events,
    ...props.draft.sessions,
  ]);
  return {
    existing,
    noTimeLeft: !existing && !firstSlot,
    start: clockValue(
      existing?.startsAt ?? firstSlot?.startsAt ?? props.earliestAt,
      props.timezone,
    ),
    allocations: existing?.allocations ?? [
      { taskId: props.editing.taskId, plannedMinutes: firstSlot?.minutes ?? minutes },
    ],
  };
}

function AllocationFields({
  allocations,
  names,
  onChange,
}: {
  readonly allocations: DailyPlanSession['allocations'];
  readonly names: ReadonlyMap<string, string>;
  readonly onChange: (value: DailyPlanSession['allocations']) => void;
}): JSX.Element {
  return (
    <div className="space-y-2">
      {allocations.map((part, index) => (
        <div key={part.taskId} className="flex flex-wrap items-center gap-2">
          <span className="text-body-medium min-w-0 basis-full break-words sm:flex-1 sm:basis-auto">
            {names.get(part.taskId) ?? 'Task'}
          </span>
          <Input
            className="w-16"
            type="number"
            min={1}
            inputMode="numeric"
            aria-label={`Duration for ${names.get(part.taskId) ?? 'Task'}`}
            value={part.plannedMinutes}
            onChange={(event) => {
              onChange(
                allocations.map((value, i) =>
                  i === index ? { ...value, plannedMinutes: Number(event.target.value) } : value,
                ),
              );
            }}
          />
          <span className="text-body-medium">min</span>
          {allocations.length > 1 ? (
            <Button
              variant="ghost"
              size="sm"
              aria-label={`Remove ${names.get(part.taskId) ?? 'Task'} from block`}
              onClick={() => {
                onChange(allocations.filter((_, i) => i !== index));
              }}
            >
              Remove
            </Button>
          ) : null}
        </div>
      ))}
    </div>
  );
}

function useSessionForm(props: SessionEditorProps) {
  const initial = initialValues(props);
  const [start, setStart] = useState(initial.start);
  const [allocations, setAllocations] = useState(initial.allocations);
  const [pinned, setPinned] = useState(initial.existing?.pinned ?? false);
  const duration = allocations.reduce((sum, part) => sum + part.plannedMinutes, 0);
  const save = (): void => {
    if (initial.noTimeLeft) return;
    const [hour, minute] = start.split(':').map(Number);
    const startsAt = instantAt(
      props.date,
      (hour ?? 0) * 60 + (minute ?? 0),
      props.timezone,
    ).toISOString();
    props.onSave({
      id: initial.existing?.id ?? crypto.randomUUID(),
      startsAt,
      endsAt: new Date(Date.parse(startsAt) + duration * 60_000).toISOString(),
      allocations,
      pinned,
      placementSource: 'manual',
    });
  };
  const otherTasks = props.draft.tasks.filter(
    (task) =>
      !allocations.some((part) => part.taskId === task.taskId) &&
      unplacedMinutes(props.draft, task.taskId, props.actual ?? [], Date.parse(props.earliestAt)) >
        0,
  );
  return {
    initial,
    start,
    setStart,
    allocations,
    setAllocations,
    pinned,
    setPinned,
    duration,
    save,
    otherTasks,
  };
}

function SessionActions({
  props,
  existingId,
  allocations,
  noTimeLeft,
  save,
}: {
  readonly props: SessionEditorProps;
  readonly existingId: string | undefined;
  readonly allocations: DailyPlanSession['allocations'];
  readonly noTimeLeft: boolean;
  readonly save: () => void;
}): JSX.Element {
  return (
    <DialogFooter>
      {existingId ? (
        <Button
          variant="ghost"
          onClick={() => {
            props.onRemove(existingId);
          }}
        >
          Unschedule
        </Button>
      ) : null}
      <Button variant="ghost" onClick={props.onCancel}>
        Cancel
      </Button>
      <Button
        onClick={save}
        disabled={
          noTimeLeft ||
          !allocations.every(
            (part) => Number.isInteger(part.plannedMinutes) && part.plannedMinutes > 0,
          )
        }
      >
        Save block
      </Button>
    </DialogFooter>
  );
}

function AddAllocation({
  props,
  tasks,
  onAdd,
}: {
  readonly props: SessionEditorProps;
  readonly tasks: DailyPlanSnapshot['tasks'];
  readonly onAdd: (taskId: string) => void;
}): JSX.Element | null {
  if (!tasks.length) return null;
  return (
    <label className="text-body-medium block">
      Add to block
      <EntitySelect
        value=""
        onChange={(next) => {
          if (next) onAdd(next);
        }}
        placeholder="Choose task"
        options={tasks.map((task) => ({
          value: task.taskId,
          label: props.names.get(task.taskId) ?? 'Task',
        }))}
      />
    </label>
  );
}

function SessionDuration({
  minutes,
  noTimeLeft,
}: {
  readonly minutes: number;
  readonly noTimeLeft: boolean;
}): JSX.Element {
  return (
    <>
      <p className="text-body-medium text-on-surface-variant">{minutes} minutes in this block</p>
      {noTimeLeft ? (
        <p role="status" className="text-body-medium text-on-surface-variant">
          No time remains before your finish time. Change your finish time or unschedule a block.
        </p>
      ) : null}
    </>
  );
}

function allocationFor(
  props: SessionEditorProps,
  taskId: string,
): DailyPlanSession['allocations'][number] {
  return {
    taskId,
    plannedMinutes: unplacedMinutes(
      props.draft,
      taskId,
      props.actual ?? [],
      Date.parse(props.earliestAt),
    ),
  };
}

/** Edit block placement and every allocation without requiring a drag gesture. */
export function SessionEditor(props: SessionEditorProps): JSX.Element {
  const form = useSessionForm(props);
  const startId = useId();
  const pinnedId = useId();
  const {
    initial,
    start,
    setStart,
    allocations,
    setAllocations,
    pinned,
    setPinned,
    duration,
    save,
    otherTasks,
  } = form;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) props.onCancel();
      }}
    >
      <DialogContent presentation={{ kind: 'centered', size: 'standard' }}>
        <DialogHeader>
          <DialogTitle>{initial.existing ? 'Edit block' : 'Schedule task'}</DialogTitle>
        </DialogHeader>
        <DialogBody className="space-y-4">
          <label
            htmlFor={startId}
            className="text-body-medium flex items-center justify-between gap-2"
          >
            Start
            <Input
              id={startId}
              className="w-32"
              type="time"
              value={start}
              onChange={(event) => {
                setStart(event.target.value);
              }}
            />
          </label>
          <AllocationFields
            allocations={allocations}
            names={props.names}
            onChange={setAllocations}
          />
          <SessionDuration minutes={duration} noTimeLeft={initial.noTimeLeft} />
          <AddAllocation
            props={props}
            tasks={otherTasks}
            onAdd={(taskId) => {
              setAllocations([...allocations, allocationFor(props, taskId)]);
            }}
          />
          <label htmlFor={pinnedId} className="text-body-medium flex items-center gap-2">
            <Checkbox
              id={pinnedId}
              checked={pinned}
              onChange={(event) => {
                setPinned(event.target.checked);
              }}
            />
            Keep this block in place
          </label>
        </DialogBody>
        <SessionActions
          props={props}
          existingId={initial.existing?.id}
          allocations={allocations}
          noTimeLeft={initial.noTimeLeft}
          save={save}
        />
      </DialogContent>
    </Dialog>
  );
}
