import { Button } from '@docket/ui/primitives';
import { ArrowUp } from '@docket/ui/icons';
import type { JSX } from 'react';

/**
 * The editor class for a composer that rests as one line: 20px of text and 6px above and below.
 *
 * @remarks
 * The rich-text editor's own 40px floor is meant for a body field. Used by the task comment box and
 * the update box, which put this editor between their buttons through `DeliverablePicker`.
 */
export const COMPOSER_LINE_FIELD = 'rounded-md px-2 py-1.5 [&_.ProseMirror]:min-h-5';

/** Props for {@link ComposerSubmit}. */
export interface ComposerSubmitProps {
  /** What the button does, such as "Comment". Shown from the `sm` width up. */
  readonly label: string;
  /** Whether the write is in flight. */
  readonly posting: boolean;
  /** Whether there is nothing to send yet, or files are still uploading. */
  readonly disabled: boolean;
}

/**
 * The send button of a one-line composer: an arrow on a phone, its label on wider screens.
 *
 * @param props - The {@link ComposerSubmitProps}.
 * @returns A submit button named by its label at every width.
 */
export function ComposerSubmit({ label, posting, disabled }: ComposerSubmitProps): JSX.Element {
  const text = posting ? 'Posting…' : label;
  return (
    <Button
      type="submit"
      size="sm"
      className="max-sm:w-8 max-sm:px-0"
      aria-label={text}
      disabled={posting || disabled}
    >
      <ArrowUp aria-hidden="true" className="sm:hidden" />
      <span className="hidden sm:inline">{text}</span>
    </Button>
  );
}
