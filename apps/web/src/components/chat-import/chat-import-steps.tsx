'use client';

/**
 * The paste step's body and the tracker in the header of the Import from a chatbot dialog. The
 * copy step needs no body; the bodies for a reply that needs work are in `chat-import-review.tsx`.
 */
import { formatDocketImport } from '@docket/work/chat-import-contract';
import { useFocusOnMount } from '@docket/ui/hooks';
import { DialogBody, StepTracker, Textarea } from '@docket/ui/primitives';
import type { JSX } from 'react';

/**
 * Where the dialog stands. `review` is a reply that needs work: an export with mistakes, or text
 * with no export. A valid export never reaches it in the dialog; it opens as a draft plan, which
 * is where it is reviewed.
 */
export type ChatImportStep = 'copy' | 'paste' | 'review';

/** The stages, named for what they stand for; the description under the tracker says what to do. */
const STAGES = ['Prompt', 'Reply', 'Review'] as const;

/** Where each step sits in {@link STAGES}. */
const STAGE_INDEX: Record<ChatImportStep, number> = { copy: 0, paste: 1, review: 2 };

/** Props for {@link ImportSteps}. */
interface ImportStepsProps {
  readonly step: ChatImportStep;
}

/** The numbered stages, so the person always knows how far along they are. */
export function ImportSteps({ step }: ImportStepsProps): JSX.Element {
  return <StepTracker aria-label="Import steps" steps={STAGES} current={STAGE_INDEX[step]} />;
}

/** Props for {@link PasteStep}. */
interface PasteStepProps {
  readonly text: string;
  /** True while a valid export is being opened as a draft plan. */
  readonly opening: boolean;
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
export function PasteStep({ text, opening, onTextChange, onPasted }: PasteStepProps): JSX.Element {
  // The paste step only ever appears after a move, so the field may take focus as it mounts.
  const focusRef = useFocusOnMount<HTMLTextAreaElement>();
  return (
    <DialogBody>
      <Textarea
        ref={focusRef}
        aria-label="Chatbot’s reply"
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
