'use client';

/**
 * `@docket/ui` — a short code edited where it is shown.
 *
 * @remarks
 * For an identifier such as a team's key, which reads as a tag everywhere else. A boxed field would
 * break the line of names and summaries around it, so the input is drawn as that tag, with a pencil
 * that says it can be changed. A refused value turns the tag to the error tone; put the reason in a
 * `FieldError` nearby and point `aria-describedby` at it.
 */
import type * as React from 'react';

import { Edit } from '../icons';
import { cn } from '../lib/utils';

/** Props for {@link TagInput}. */
export interface TagInputProps extends Omit<React.ComponentProps<'input'>, 'size'> {
  /** Whether the current value was refused. */
  readonly invalid?: boolean | undefined;
}

/** The tag-shaped input, as wide as its value. */
export function TagInput({
  className,
  invalid = false,
  value,
  ...props
}: TagInputProps): React.JSX.Element {
  const length = typeof value === 'string' ? value.length : 0;

  return (
    <label
      className={cn(
        'focus-within:ring-ring relative inline-flex h-8 shrink-0 cursor-text items-center gap-1.5 rounded-md px-2 focus-within:ring-2',
        // Drawn 32px tall everywhere; on touch an unseen margin makes the tap area 44px.
        'coarse:after:absolute coarse:after:inset-x-0 coarse:after:-inset-y-1.5',
        invalid
          ? 'bg-error-container text-on-error-container'
          : 'bg-surface-container-highest text-on-surface-variant',
        className,
      )}
    >
      <input
        {...props}
        value={value}
        aria-invalid={invalid ? true : undefined}
        size={Math.max(length, 3)}
        className="text-label-large placeholder:text-on-surface-variant bg-transparent font-mono uppercase outline-none disabled:opacity-50"
      />
      <Edit aria-hidden="true" className="size-4 shrink-0" />
    </label>
  );
}
