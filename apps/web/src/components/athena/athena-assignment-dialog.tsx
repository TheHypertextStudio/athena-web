'use client';

/** Ask Athena to work on existing work while keeping its eventual change subject to review. */
import { notify } from '@docket/ui/components';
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
  Text,
  Textarea,
} from '@docket/ui/primitives';
import { type JSX, useRef, useState } from 'react';

import { failureMessage } from '@/lib/failure-presentation';
import DocketLink from '@/components/docket-link';

import { type AthenaAssignmentTarget, useAthenaAssignment } from './athena-assignment-mutations';

/** Props for the owner-authenticated assignment prompt. */
export interface AthenaAssignmentDialogProps {
  readonly open: boolean;
  readonly onOpenChange: (open: boolean) => void;
  readonly target: AthenaAssignmentTarget;
  /** What the workspace calls this kind of work, in lower case. */
  readonly noun: string;
}

/** Keep the assignment request and the objective inside this one prompt. */
function useAssignmentPrompt({
  target,
  noun,
  onOpenChange,
}: Pick<AthenaAssignmentDialogProps, 'target' | 'noun' | 'onOpenChange'>) {
  const [objective, setObjective] = useState('');
  const submitting = useRef(false);
  const assignment = useAthenaAssignment(target);

  const changeOpen = (next: boolean): void => {
    if (assignment.isPending) return;
    if (!next) {
      setObjective('');
      assignment.reset();
    }
    onOpenChange(next);
  };

  const start = (): void => {
    const trimmed = objective.trim();
    if (trimmed.length === 0 || submitting.current) return;
    submitting.current = true;
    assignment.mutate(trimmed, {
      onSuccess: () => {
        setObjective('');
        onOpenChange(false);
        notify({
          title: `Athena started work on this ${noun}`,
          detail: 'You can review Athena’s proposal before anything changes.',
          tone: 'positive',
          action: { label: 'Open Athena', href: '/athena' },
        });
      },
      onSettled: () => {
        submitting.current = false;
      },
    });
  };

  const error = assignment.error
    ? failureMessage(assignment.error, `Could not start Athena on this ${noun}.`)
    : null;
  return { objective, setObjective, pending: assignment.isPending, error, changeOpen, start };
}

/**
 * Collect an objective and start one durable assignment on the selected Athena runtime.
 *
 * @param props - The work's identity and controlled dialog state.
 * @returns A prompt that keeps the objective available when submission fails.
 */
export function AthenaAssignmentDialog({
  open,
  onOpenChange,
  target,
  noun,
}: AthenaAssignmentDialogProps): JSX.Element {
  const prompt = useAssignmentPrompt({ target, noun, onOpenChange });

  return (
    <Dialog open={open} onOpenChange={prompt.changeOpen}>
      <DialogContent presentation={{ kind: 'centered', size: 'standard', height: 'content' }}>
        <DialogHeader>
          <DialogTitle>Ask Athena to work on this {noun}</DialogTitle>
          <DialogDescription>
            You will review Athena’s proposal before Docket changes anything.
          </DialogDescription>
        </DialogHeader>
        <DialogBody className="flex flex-col gap-4">
          <Field label="What should Athena do?">
            <Textarea
              controlSize="lg"
              value={prompt.objective}
              maxLength={4_000}
              rows={4}
              disabled={prompt.pending}
              onChange={(event) => {
                prompt.setObjective(event.currentTarget.value);
              }}
            />
          </Field>
          {prompt.error ? (
            <div className="flex flex-col items-start gap-1">
              <Text as="p" token="body-medium" tone="error" role="alert">
                {prompt.error}
              </Text>
              <Button asChild variant="link" controlSize="md">
                <DocketLink href="/settings/athena">Check Athena Settings</DocketLink>
              </Button>
            </div>
          ) : null}
        </DialogBody>
        <DialogFooter>
          <Button
            variant="ghost"
            controlSize="lg"
            disabled={prompt.pending}
            onClick={() => {
              prompt.changeOpen(false);
            }}
          >
            Cancel
          </Button>
          <Button
            controlSize="lg"
            disabled={prompt.objective.trim().length === 0 || prompt.pending}
            onClick={prompt.start}
          >
            {prompt.pending ? 'Starting…' : 'Start work'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
