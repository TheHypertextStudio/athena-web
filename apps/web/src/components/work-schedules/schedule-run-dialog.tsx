'use client';
import { useState, type JSX } from 'react';
import type { WorkScheduleOut } from '@docket/work/work-schedule-management';
import { todayIso } from '@docket/ui/components';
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
} from '@docket/ui/primitives';
import { DatePicker } from '@/components/date-picker';
import { useWorkScheduleWrites } from './work-schedule-queries';

/** Run one explicit civil date with a stable retry key while preserving rejected input. */
export function ScheduleRunDialog({
  orgId,
  schedule,
  onClose,
}: {
  readonly orgId: string;
  readonly schedule: WorkScheduleOut;
  readonly onClose: () => void;
}): JSX.Element {
  const [date, setDate] = useState(todayIso);
  const [key] = useState(() => `manual:${crypto.randomUUID()}`);
  const writes = useWorkScheduleWrites(orgId);
  const run = async (): Promise<void> => {
    try {
      await writes.run.mutateAsync({
        id: schedule.id,
        scheduledFor: date,
        ...(schedule.revision.trigger.kind === 'manual' ||
        schedule.revision.trigger.kind === 'event'
          ? { occurrenceKey: key }
          : {}),
      });
      onClose();
    } catch {
      // The write reports its own failure. The dialog stays open with the date kept.
    }
  };
  return (
    <Dialog
      open
      onOpenChange={(value) => {
        if (!value && !writes.run.isPending) onClose();
      }}
    >
      <DialogContent presentation={{ kind: 'centered', size: 'compact' }}>
        <DialogHeader>
          <DialogTitle>Run {schedule.name}</DialogTitle>
          <DialogDescription>
            Create this schedule’s work for one date. The run uses the saved schedule and keeps the
            normal cadence.
          </DialogDescription>
        </DialogHeader>
        <DialogBody>
          <Field label="Run date">
            <DatePicker
              ariaLabel="Manual run date"
              placeholder="Choose a date"
              value={date}
              onChange={(value) => {
                if (value) setDate(value);
              }}
              disabled={writes.run.isPending}
              triggerVariant="secondary"
            />
          </Field>
        </DialogBody>
        <DialogFooter>
          <Button variant="ghost" disabled={writes.run.isPending} onClick={onClose}>
            Cancel
          </Button>
          <Button disabled={writes.run.isPending || !date} onClick={() => void run()}>
            {writes.run.isPending ? 'Creating work…' : 'Create this run'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
