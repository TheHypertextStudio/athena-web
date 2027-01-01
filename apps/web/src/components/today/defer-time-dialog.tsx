'use client';

/** `today/defer-time-dialog` — choose the exact time a Needs attention row returns. */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  FieldError,
} from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import { CalendarTimeField } from '@/components/calendar/calendar-time-field';
import {
  fromLocalInputValue,
  localInputResolutionError,
  type LocalInputOccurrence,
  toLocalInputValue,
} from '@/components/calendar/datetime-input';

import { formatDeferTime } from './needs-you-items';

/** How far ahead the field starts, so the first value is already valid. */
const DEFAULT_LEAD_MS = 2 * 3_600_000;

/** Props for {@link DeferTimeDialog}. */
export interface DeferTimeDialogProps {
  readonly displayTimezone: string;
  /** The item's own deadline; the chosen time must come first. */
  readonly before: string | null;
  readonly onDefer: (until: string) => void;
  readonly onClose: () => void;
}

/** What {@link deferTimeError} checks. */
interface DeferTimeCheck {
  readonly until: string;
  readonly before: string | null;
  readonly displayTimezone: string;
}

/** Why a chosen time cannot be used, or null when it can. */
function deferTimeError({ until, before, displayTimezone }: DeferTimeCheck): string | null {
  if (Date.parse(until) <= Date.now()) return 'Choose a time later than now.';
  if (before !== null && Date.parse(until) >= Date.parse(before)) {
    const deadline = formatDeferTime({ until: before, now: new Date(), displayTimezone });
    return `This question closes at ${deadline}. Choose an earlier time.`;
  }
  return null;
}

/** Pick a date and time to defer to. */
export function DeferTimeDialog({
  displayTimezone,
  before,
  onDefer,
  onClose,
}: DeferTimeDialogProps): JSX.Element {
  const [value, setValue] = useState(() =>
    toLocalInputValue(new Date(Date.now() + DEFAULT_LEAD_MS).toISOString(), displayTimezone),
  );
  const [occurrence, setOccurrence] = useState<LocalInputOccurrence | null>(null);
  const [error, setError] = useState<string | null>(null);

  const submit = (): void => {
    const until = fromLocalInputValue(value, displayTimezone, occurrence);
    const problem =
      until === null
        ? (localInputResolutionError(value, displayTimezone, occurrence, 'return') ??
          'Choose a date and time.')
        : deferTimeError({ until, before, displayTimezone });
    setError(problem);
    if (until === null || problem !== null) return;
    onClose();
    onDefer(until);
  };

  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <form
          noValidate
          className="flex min-h-0 flex-1 flex-col"
          onSubmit={(event) => {
            event.preventDefault();
            submit();
          }}
        >
          <DialogHeader>
            <DialogTitle>Snooze until</DialogTitle>
          </DialogHeader>
          <DialogBody className="flex flex-col gap-2">
            <CalendarTimeField
              label="Date and time"
              value={value}
              displayTimezone={displayTimezone}
              occurrence={occurrence}
              invalid={error !== null}
              onValueChange={(next) => {
                setValue(next);
                setOccurrence(null);
                setError(null);
              }}
              onOccurrenceChange={setOccurrence}
            />
            {error ? <FieldError>{error}</FieldError> : null}
          </DialogBody>
          <DialogFooter>
            <Button type="button" variant="secondary" onClick={onClose}>
              Cancel
            </Button>
            <Button type="submit">Snooze</Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
