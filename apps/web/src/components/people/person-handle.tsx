'use client';

/**
 * `people` — a person's username: the handle of their ATProto account, shown after their name.
 *
 * @remarks
 * The name leads and the handle follows, so a person reads as themselves first and as an account
 * second. The handle is the person's own (their server owns it), so Docket shows it exactly as it
 * resolves: always with its `@`, never shortened by suffix, never translated, never marked with a
 * badge. Space runs out by truncating the end of the line, and the full handle stays in the
 * element's title.
 *
 * People without a verified handle render nothing here. There is no "no username" placeholder.
 *
 * See the username section of docs/engineering/specs/atproto-sign-in.md.
 */
import { Check, Copy } from '@docket/ui/icons';
import { cn } from '@docket/ui/lib/utils';
import type { JSX } from 'react';

import { useCopyFeedback } from '@/lib/use-copy-feedback';

/** A handle as people read it, with its `@`. */
export function formatHandle(handle: string): string {
  return `@${handle}`;
}

/** Props for {@link PersonHandle}. */
export interface PersonHandleProps {
  /** The verified handle, without `@`; nothing renders when it is null or absent. */
  readonly handle: string | null | undefined;
  /** Extra classes, such as a type token for the surrounding density. */
  readonly className?: string;
}

/**
 * The handle as quiet text after a name.
 *
 * @param props - The {@link PersonHandleProps}.
 * @returns The handle, or null when the person has none.
 */
export function PersonHandle({ handle, className }: PersonHandleProps): JSX.Element | null {
  if (!handle) return null;
  const text = formatHandle(handle);
  return (
    <span
      translate="no"
      dir="ltr"
      title={text}
      className={cn('text-on-surface-variant block min-w-0 truncate', className)}
    >
      {text}
    </span>
  );
}

/** Props for {@link CopyableHandle}. */
export interface CopyableHandleProps {
  /** The verified handle, without `@`. */
  readonly handle: string;
  /** Extra classes for the control. */
  readonly className?: string;
}

/**
 * The handle as a control that copies it, for places people go to share who they are: their own
 * profile and a person's page.
 *
 * @param props - The {@link CopyableHandleProps}.
 * @returns The copy control with its live-region acknowledgement.
 */
export function CopyableHandle({ handle, className }: CopyableHandleProps): JSX.Element {
  const text = formatHandle(handle);
  const { state, announcement, copyText } = useCopyFeedback({
    copiedMessage: 'Username copied.',
  });
  return (
    <>
      <button
        type="button"
        aria-label={`Copy username ${text}`}
        data-copy-state={state}
        title={text}
        onClick={() => {
          void copyText(text);
        }}
        className={cn(
          'text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface focus-visible:ring-ring group -mx-1.5 inline-flex max-w-full min-w-0 items-center gap-1.5 self-start rounded-md px-1.5 py-0.5 text-left outline-none focus-visible:ring-2',
          className,
        )}
      >
        <span translate="no" dir="ltr" className="min-w-0 truncate">
          {text}
        </span>
        {state === 'copied' ? (
          <Check aria-hidden className="text-primary size-3.5 shrink-0" />
        ) : (
          <Copy
            aria-hidden
            className="size-3.5 shrink-0 opacity-0 transition-opacity group-hover:opacity-100 group-focus-visible:opacity-100"
          />
        )}
      </button>
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </span>
    </>
  );
}
