'use client';

/** `daily-planning/defer-reason-dialog` — say why a task is being deferred a third time. */
import {
  Button,
  Dialog,
  DialogBody,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Textarea,
} from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import { type JSX, useState } from 'react';

import type { DeferralReason, DeferrableTask, TaskDeferral } from './use-task-deferral';

type ReasonKind = DeferralReason['kind'];

const REASONS: readonly { readonly kind: ReasonKind; readonly label: string }[] = [
  { kind: 'blocked', label: 'Blocked' },
  { kind: 'not_important', label: 'Not important right now' },
  { kind: 'needs_info', label: 'Needs more information' },
  { kind: 'other', label: 'Other' },
];
/** Matches the server's limit on the posted comment. */
const COMMENT_LIMIT = 1000;

/** The reason to send, or null while the form cannot be sent. */
function toReason(kind: ReasonKind | null, comment: string): DeferralReason | null {
  const note = comment.trim();
  if (kind === null) return null;
  if (kind === 'other') return note === '' ? null : { kind, note };
  return note === '' ? { kind } : { kind, note };
}

/** Props for {@link ReasonOption}. */
interface ReasonOptionProps {
  readonly kind: ReasonKind;
  readonly label: string;
  readonly checked: boolean;
  readonly onSelect: (kind: ReasonKind) => void;
}

function ReasonOption({ kind, label, checked, onSelect }: ReasonOptionProps): JSX.Element {
  return (
    <label
      className={cn(
        'text-body-medium flex min-h-10 cursor-pointer items-center gap-3 rounded-lg px-3 py-2 transition-colors',
        checked
          ? 'bg-secondary-container text-on-secondary-container'
          : 'hover:bg-surface-container',
      )}
    >
      <input
        type="radio"
        name="defer-reason"
        value={kind}
        checked={checked}
        onChange={() => {
          onSelect(kind);
        }}
        className="accent-primary size-4"
      />
      {label}
    </label>
  );
}

/** Props for {@link DeferReasonDialog}. */
export interface DeferReasonDialogProps {
  readonly deferral: TaskDeferral;
}

interface ReasonFormProps extends DeferReasonDialogProps {
  readonly task: DeferrableTask;
}

/** The open form, mounted per task so each starts empty. */
function ReasonForm({ deferral, task }: ReasonFormProps): JSX.Element {
  const [kind, setKind] = useState<ReasonKind | null>(null);
  const [comment, setComment] = useState('');
  const reason = toReason(kind, comment);
  return (
    <form
      className="flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (reason) void deferral.defer(task, reason);
      }}
    >
      <DialogHeader>
        <DialogTitle>Why defer “{task.title}” again?</DialogTitle>
      </DialogHeader>
      <DialogBody className="flex flex-col gap-4">
        <fieldset className="flex flex-col gap-1">
          <legend className="sr-only">Reason</legend>
          {REASONS.map((option) => (
            <ReasonOption
              key={option.kind}
              {...option}
              checked={option.kind === kind}
              onSelect={setKind}
            />
          ))}
        </fieldset>
        <Field label="Comment on the task">
          <Textarea
            rows={2}
            value={comment}
            maxLength={COMMENT_LIMIT}
            required={kind === 'other'}
            onChange={(event) => {
              setComment(event.target.value);
            }}
          />
        </Field>
      </DialogBody>
      <DialogFooter>
        <Button type="button" variant="secondary" onClick={deferral.cancelReason}>
          Cancel
        </Button>
        <Button type="submit" disabled={!reason || deferral.deferring}>
          Defer
        </Button>
      </DialogFooter>
    </form>
  );
}

/** Ask why a task is moving again, whenever a deferral is waiting for a reason. */
export function DeferReasonDialog({ deferral }: DeferReasonDialogProps): JSX.Element | null {
  const task = deferral.reasonFor;
  if (!task) return null;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) deferral.cancelReason();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <ReasonForm key={task.taskId} deferral={deferral} task={task} />
      </DialogContent>
    </Dialog>
  );
}
