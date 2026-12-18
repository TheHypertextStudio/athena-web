'use client';

/**
 * The paste step's body and the tracker in the header of the Import from a chatbot dialog. The
 * copy step needs no body; the bodies for a reply that needs work are in `chat-import-review.tsx`.
 */
import { formatDocketImport } from '@docket/work/chat-import-contract';
import { Check } from '@docket/ui/icons';
import { DialogBody, Text, Textarea } from '@docket/ui/primitives';
import { cn } from '@docket/ui/lib/utils';
import type { JSX } from 'react';

/**
 * Where the dialog stands. `review` is an export with mistakes, shown as the plan it would become.
 * A valid export never reaches it; it opens as a draft plan. Text with no export stays on `paste`.
 */
export type ChatImportStep = 'copy' | 'paste' | 'review';

/**
 * The two stages, named for what they stand for; the description under the tracker says what to
 * do. A reply that needs work is still the Reply stage.
 */
const TRACKER = [
  { number: 1, label: 'Prompt' },
  { number: 2, label: 'Reply' },
] as const;

/** Props for {@link StepTracker}. */
interface StepTrackerProps {
  readonly step: ChatImportStep;
}

/** The numbered stages, so the person always knows how far along they are. */
export function StepTracker({ step }: StepTrackerProps): JSX.Element {
  const current = step === 'copy' ? 1 : 2;
  return (
    <ol className="flex items-center gap-2" aria-label="Import steps">
      {TRACKER.map((item, index) => {
        const done = item.number < current;
        const active = item.number === current;
        return (
          <li
            key={item.number}
            className="flex items-center gap-2"
            aria-current={active ? 'step' : undefined}
          >
            {index > 0 ? <span aria-hidden="true" className="bg-outline-variant h-px w-6" /> : null}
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

/** Props for {@link PasteStep}. */
interface PasteStepProps {
  readonly text: string;
  /** True while a valid export is being opened as a draft plan. */
  readonly opening: boolean;
  /** True when the text was checked and holds no export; the line above the field says why. */
  readonly invalid: boolean;
  readonly onTextChange: (text: string) => void;
  /** A reply pasted into the empty field, laid out, for the dialog to check at once. */
  readonly onPasted: (text: string) => void;
}

/**
 * Step 2: take the chatbot's reply. The field takes focus, so the person can paste as soon as they
 * come back from the chatbot. A reply pasted into the empty field is laid out, with its import
 * block indented, and moves on at once: a valid export opens as a draft plan. Typing or pasting
 * into text that is already there edits it in place.
 */
export function PasteStep({
  text,
  opening,
  invalid,
  onTextChange,
  onPasted,
}: PasteStepProps): JSX.Element {
  return (
    <DialogBody>
      <Textarea
        aria-label="Chatbot’s reply"
        aria-invalid={invalid}
        autoFocus
        disabled={opening}
        value={text}
        rows={12}
        spellCheck={false}
        className="text-body-small font-mono"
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
    </DialogBody>
  );
}
