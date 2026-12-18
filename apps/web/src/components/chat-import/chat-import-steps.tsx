'use client';

/**
 * The first two bodies of the Import from a chatbot dialog, and the tracker in its header. Each
 * step fills the dialog on its own; the review bodies are in `chat-import-review.tsx`.
 */
import { formatDocketImport } from '@docket/work/chat-import-contract';
import { Check } from '@docket/ui/icons';
import { DialogBody, Field, Input, Text, Textarea } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { JSX } from 'react';

/** Where the dialog stands. What the review shows depends on what was pasted. */
export type ChatImportStep = 'copy' | 'paste' | 'review';

const TRACKER = [
  { step: 'copy', number: 1, label: 'Copy the prompt' },
  { step: 'paste', number: 2, label: 'Paste the reply' },
  { step: 'review', number: 3, label: 'Review' },
] as const;

/** Props for {@link StepTracker}. */
interface StepTrackerProps {
  readonly step: ChatImportStep;
}

/** Three numbered steps, so the person always knows how far along they are and what is left. */
export function StepTracker({ step }: StepTrackerProps): JSX.Element {
  const current = TRACKER.find((item) => item.step === step)?.number ?? 1;
  return (
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-2" aria-label="Import steps">
      {TRACKER.map((item, index) => {
        const done = item.number < current;
        const active = item.number === current;
        return (
          <li
            key={item.number}
            className="flex items-center gap-2 max-sm:pe-2"
            aria-current={active ? 'step' : undefined}
          >
            {index > 0 ? (
              <span aria-hidden="true" className="bg-outline-variant hidden h-px w-6 sm:block" />
            ) : null}
            <span
              aria-hidden="true"
              className={cn(
                'inline-flex size-6 items-center justify-center rounded-full [&>svg]:size-4',
                done || active
                  ? 'bg-primary text-on-primary'
                  : 'bg-surface-container-highest text-on-surface-variant',
              )}
            >
              {done ? (
                <Check />
              ) : (
                <Text token="label-medium" tone="inherit">
                  {item.number}
                </Text>
              )}
            </span>
            <Text token="label-large" tone={active ? 'default' : 'muted'}>
              {item.label}
            </Text>
          </li>
        );
      })}
    </ol>
  );
}

/** Props for {@link CopyStep}. */
interface CopyStepProps {
  readonly topic: string;
  readonly onTopicChange: (topic: string) => void;
}

/** Step 1: the one prompt, which the person can limit to a topic before copying it. */
export function CopyStep({ topic, onTopicChange }: CopyStepProps): JSX.Element {
  return (
    <DialogBody>
      <Field
        label="Limit to a topic (optional)"
        description="Leave it empty to bring over the whole conversation."
      >
        <Input
          value={topic}
          placeholder="For example, the beta launch"
          onChange={(event) => {
            onTopicChange(event.target.value);
          }}
        />
      </Field>
    </DialogBody>
  );
}

/** Props for {@link PasteStep}. */
interface PasteStepProps {
  readonly text: string;
  readonly onTextChange: (text: string) => void;
  /** A reply pasted into the empty field, laid out; the dialog moves on to the review. */
  readonly onPasted: (text: string) => void;
}

/**
 * Step 2: take the chatbot's reply. A reply pasted into the empty field is laid out, with its
 * import block indented, and goes straight to the review. Typing or pasting into text that is
 * already there edits it in place.
 */
export function PasteStep({ text, onTextChange, onPasted }: PasteStepProps): JSX.Element {
  return (
    <DialogBody>
      <Field label="Chatbot’s reply">
        <Textarea
          value={text}
          rows={12}
          spellCheck={false}
          className="text-body-small font-mono"
          placeholder="Paste the chatbot’s reply here."
          onPaste={(event) => {
            if (text.trim().length > 0) return;
            const pasted = event.clipboardData.getData('text/plain');
            if (pasted.trim().length === 0) return;
            event.preventDefault();
            onPasted(formatDocketImport(pasted));
          }}
          onChange={(event) => {
            onTextChange(event.target.value);
          }}
        />
      </Field>
    </DialogBody>
  );
}
