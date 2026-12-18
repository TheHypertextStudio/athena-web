'use client';

/** Dialog-based creation and whole-series editing for canonical expected locations. */
import type {
  WorkLocationAssertionCreate,
  WorkLocationAssertionOut,
  WorkLocationSchedule,
  WorkPlaceOut,
} from '@docket/planning/work-location-contract';
import {
  Button,
  Checkbox,
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError,
  Select,
} from '@docket/ui/primitives';
import { type JSX, type SubmitEventHandler, useEffect, useId, useState } from 'react';

import { CalendarTimeField } from '@/components/calendar/calendar-time-field';
import {
  fromLocalInputValue,
  type LocalInputOccurrence,
  localInputOccurrenceForInstant,
  localInputResolutionError,
  toLocalInputValue,
} from '@/components/calendar/datetime-input';
import { DatePicker } from '@/components/date-picker';

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
type ScheduleMode = WorkLocationSchedule['type'];

/** Props for {@link ScheduleEditorDialog}. */
export interface ScheduleEditorDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly places: readonly WorkPlaceOut[];
  readonly timezone: string;
  readonly assertion: WorkLocationAssertionOut | null;
  readonly pending: boolean;
  readonly onSave: (value: WorkLocationAssertionCreate) => void;
}

/** Return a local `HH:mm` value as minutes after midnight. */
function timeMinutes(value: string): number | null {
  const match = /^(\d{2}):(\d{2})$/.exec(value);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null;
}

/** Return canonical minutes as a local `HH:mm` editor value. */
function minuteInput(value: number): string {
  return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`;
}

/** Name the validation message for the date and time controls only while one is showing. */
function describedBy(error: string | null, id: string): string | undefined {
  return error ? id : undefined;
}

/** The one validation line for the date and time range, spanning the dialog's grid. */
function ScheduleValidationError(props: {
  readonly id: string;
  readonly error: string | null;
}): JSX.Element | null {
  if (!props.error) return null;
  return (
    <div className="@2xl:col-span-2">
      <FieldError id={props.id}>{props.error}</FieldError>
    </div>
  );
}

interface ScheduleModeFieldProps {
  readonly value: ScheduleMode;
  readonly onChange: (mode: ScheduleMode) => void;
}

function ScheduleModeField({ value, onChange }: ScheduleModeFieldProps): JSX.Element {
  const id = useId();
  return (
    <label htmlFor={id} className="text-on-surface-variant text-label-large flex flex-col gap-1">
      Schedule
      <Select
        id={id}
        value={value}
        onChange={(event) => {
          onChange(event.target.value as ScheduleMode);
        }}
      >
        <option value="one_off_all_day">One day · all day</option>
        <option value="one_off_timed">One day · part day</option>
        <option value="weekly_all_day">Weekly · all day</option>
        <option value="weekly_timed">Weekly · part day</option>
      </Select>
    </label>
  );
}

function WeekdaysFieldset(props: {
  readonly weekdays: readonly number[];
  readonly onChange: (weekdays: number[]) => void;
}): JSX.Element {
  return (
    <fieldset className="flex flex-wrap gap-3 @2xl:col-span-2">
      <legend className="text-on-surface-variant text-label-large mb-1">Weekdays</legend>
      {WEEKDAYS.map((label, day) => (
        <label
          key={label}
          className="text-on-surface text-label-large flex min-h-10 items-center gap-2"
        >
          <Checkbox
            checked={props.weekdays.includes(day)}
            onChange={(event) => {
              props.onChange(
                event.target.checked
                  ? [...props.weekdays, day].sort()
                  : props.weekdays.filter((value) => value !== day),
              );
            }}
          />
          {label}
        </label>
      ))}
    </fieldset>
  );
}

/** Render a complete schedule editor only while the user creates or edits a series. */
export function ScheduleEditorDialog({
  open,
  onOpenChange,
  places,
  timezone,
  assertion,
  pending,
  onSave,
}: ScheduleEditorDialogProps): JSX.Element {
  const errorId = useId();
  const [placeId, setPlaceId] = useState('');
  const [mode, setMode] = useState<ScheduleMode>('one_off_all_day');
  const [date, setDate] = useState('');
  const [effectiveUntil, setEffectiveUntil] = useState('');
  const [startTime, setStartTime] = useState('09:00');
  const [endTime, setEndTime] = useState('17:00');
  const [weekdays, setWeekdays] = useState<number[]>([0, 1, 2, 3, 4]);
  const [startOccurrence, setStartOccurrence] = useState<LocalInputOccurrence | null>(null);
  const [endOccurrence, setEndOccurrence] = useState<LocalInputOccurrence | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const schedule = assertion?.schedule;
    setPlaceId(assertion?.placeId ?? places[0]?.id ?? '');
    setMode(schedule?.type ?? 'one_off_all_day');
    setEffectiveUntil(
      schedule?.type === 'weekly_all_day' || schedule?.type === 'weekly_timed'
        ? (schedule.effectiveUntil ?? '')
        : '',
    );
    setWeekdays(
      schedule?.type === 'weekly_all_day' || schedule?.type === 'weekly_timed'
        ? schedule.weekdays
        : [0, 1, 2, 3, 4],
    );
    if (schedule?.type === 'one_off_all_day') setDate(schedule.date);
    else if (schedule?.type === 'one_off_timed') {
      const localStart = toLocalInputValue(schedule.startsAt, timezone);
      const localEnd = toLocalInputValue(schedule.endsAt, timezone);
      setDate(localStart.split('T')[0] ?? '');
      setStartTime(localStart.split('T')[1] ?? '09:00');
      setEndTime(localEnd.split('T')[1] ?? '17:00');
      setStartOccurrence(localInputOccurrenceForInstant(schedule.startsAt, timezone));
      setEndOccurrence(localInputOccurrenceForInstant(schedule.endsAt, timezone));
    } else if (schedule?.type === 'weekly_all_day') setDate(schedule.effectiveFrom);
    else if (schedule?.type === 'weekly_timed') {
      setDate(schedule.effectiveFrom);
      setStartTime(minuteInput(schedule.startMinute));
      setEndTime(minuteInput(schedule.endMinute));
    } else {
      setDate('');
      setStartTime('09:00');
      setEndTime('17:00');
      setStartOccurrence(null);
      setEndOccurrence(null);
    }
    setError(null);
  }, [assertion, open, places, timezone]);

  const submit: SubmitEventHandler<HTMLFormElement> = (event) => {
    event.preventDefault();
    const selectedPlace = places.find((place) => place.id === placeId);
    const startMinute = timeMinutes(startTime);
    const endMinute = timeMinutes(endTime);
    if (!selectedPlace || !date) return;

    let schedule: WorkLocationSchedule | null = null;
    if (mode === 'one_off_all_day') schedule = { type: mode, date, timezone };
    else if (mode === 'one_off_timed' && startMinute !== null && endMinute !== null) {
      const startsAtInput = `${date}T${startTime}`;
      const endsAtInput = `${date}T${endTime}`;
      const resolutionError =
        localInputResolutionError(startsAtInput, timezone, startOccurrence, 'start') ??
        localInputResolutionError(endsAtInput, timezone, endOccurrence, 'end');
      if (resolutionError) {
        setError(resolutionError);
        return;
      }
      const startsAt = fromLocalInputValue(startsAtInput, timezone, startOccurrence);
      const endsAt = fromLocalInputValue(endsAtInput, timezone, endOccurrence);
      if (startsAt && endsAt && Date.parse(endsAt) > Date.parse(startsAt)) {
        schedule = { type: mode, startsAt, endsAt, timezone };
      }
    } else if (mode === 'weekly_all_day' && weekdays.length > 0) {
      schedule = {
        type: mode,
        effectiveFrom: date,
        effectiveUntil: effectiveUntil || null,
        weekdays,
        timezone,
      };
    } else if (
      mode === 'weekly_timed' &&
      weekdays.length > 0 &&
      startMinute !== null &&
      endMinute !== null &&
      endMinute > startMinute
    ) {
      schedule = {
        type: mode,
        effectiveFrom: date,
        effectiveUntil: effectiveUntil || null,
        weekdays,
        startMinute,
        endMinute,
        timezone,
      };
    }
    if (!schedule) {
      setError('Choose a valid date and time range.');
      return;
    }
    setError(null);
    onSave({ placeId: selectedPlace.id, schedule });
  };

  const weekly = mode.startsWith('weekly');
  const dateLabel = weekly ? 'Effective from' : 'Date';
  const invalid = error !== null;
  const errorDescribedBy = describedBy(error, errorId);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!pending) onOpenChange(next);
      }}
    >
      <DialogContent
        presentation={{ kind: 'centered', size: 'large', height: 'content' }}
        containerQuery
      >
        <DialogHeader>
          <DialogTitle>{assertion ? 'Edit schedule' : 'Add schedule'}</DialogTitle>
          <DialogDescription>Choose where you expect to work and when.</DialogDescription>
        </DialogHeader>
        <form className="contents" onSubmit={submit}>
          <DialogBody className="grid content-start gap-4 @2xl:grid-cols-2">
            <label className="text-on-surface-variant text-label-large flex flex-col gap-1">
              Place
              <Select
                value={placeId}
                onChange={(event) => {
                  setPlaceId(event.target.value);
                }}
              >
                {places.map((place) => (
                  <option key={place.id} value={place.id}>
                    {place.name}
                  </option>
                ))}
              </Select>
            </label>
            <ScheduleModeField
              value={mode}
              onChange={(next) => {
                setMode(next);
                setError(null);
              }}
            />
            <div className="text-on-surface-variant text-label-large flex flex-col gap-1">
              <span>{dateLabel}</span>
              <DatePicker
                ariaLabel={dateLabel}
                placeholder="Pick a day"
                triggerVariant="secondary"
                value={date || null}
                max={effectiveUntil || undefined}
                invalid={invalid}
                describedBy={errorDescribedBy}
                onChange={(nextDate) => {
                  setDate(nextDate ?? '');
                  setStartOccurrence(null);
                  setEndOccurrence(null);
                }}
              />
            </div>
            {weekly ? (
              <div className="text-on-surface-variant text-label-large flex flex-col gap-1">
                <span>Ends</span>
                <DatePicker
                  ariaLabel="End date"
                  placeholder="No end date"
                  triggerVariant="secondary"
                  value={effectiveUntil || null}
                  min={date || undefined}
                  onChange={(nextDate) => {
                    setEffectiveUntil(nextDate ?? '');
                  }}
                />
              </div>
            ) : null}
            {mode.endsWith('timed') ? (
              <>
                <CalendarTimeField
                  label="Start"
                  inputType="time"
                  date={date}
                  value={startTime}
                  displayTimezone={timezone}
                  occurrence={startOccurrence}
                  invalid={invalid}
                  describedBy={errorDescribedBy}
                  onValueChange={(value) => {
                    setStartTime(value);
                    setStartOccurrence(null);
                  }}
                  onOccurrenceChange={setStartOccurrence}
                />
                <CalendarTimeField
                  label="End"
                  inputType="time"
                  date={date}
                  value={endTime}
                  displayTimezone={timezone}
                  occurrence={endOccurrence}
                  invalid={invalid}
                  describedBy={errorDescribedBy}
                  onValueChange={(value) => {
                    setEndTime(value);
                    setEndOccurrence(null);
                  }}
                  onOccurrenceChange={setEndOccurrence}
                />
              </>
            ) : null}
            {weekly ? <WeekdaysFieldset weekdays={weekdays} onChange={setWeekdays} /> : null}
            <ScheduleValidationError id={errorId} error={error} />
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button" variant="ghost" disabled={pending}>
                Cancel
              </Button>
            </DialogClose>
            <Button type="submit" disabled={!placeId || !date || pending}>
              Save schedule
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
