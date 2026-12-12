'use client';

/**
 * `components` — the Bluesky handle field shared by sign-in and Connected accounts.
 *
 * @remarks
 * Bluesky accounts can live on any ATProto server, so both signing in and linking start from the
 * handle the person types. This form owns that field, its pending state and its error; callers
 * decide which flow it starts and how its actions sit on their page.
 */
import { Button, Field, Input } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useState } from 'react';

import type { AtprotoStartResult } from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoHandleForm}. */
export interface AtprotoHandleFormProps {
  /** Accessible name for the form, e.g. "Sign in with Bluesky". */
  readonly label: string;
  /** Start the flow for a handle; resolves to the URL to leave for, or copy to show. */
  readonly start: (handle: string) => Promise<AtprotoStartResult>;
  /** A message from an earlier attempt, shown under the field. */
  readonly initialError: string | null;
  /** Button size: `xl` to match the auth pages' provider buttons, `md` in settings. */
  readonly controlSize: 'md' | 'xl';
  /** Classes for the row that holds the actions. */
  readonly actionsClassName: string;
  /** Whether another control on the page is already leaving it. */
  readonly disabled?: boolean;
  /** Extra actions placed before Continue, such as Cancel. */
  readonly secondaryAction?: ReactNode;
  /** Called when the form starts or stops leaving the page. */
  readonly onPendingChange?: (pending: boolean) => void;
}

/** A handle field plus Continue; on success the browser leaves for the person's ATProto server. */
export function AtprotoHandleForm({
  label,
  start,
  initialError,
  controlSize,
  actionsClassName,
  disabled = false,
  secondaryAction,
  onPendingChange,
}: AtprotoHandleFormProps): JSX.Element {
  const [handle, setHandle] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const submit = (): void => {
    if (handle.trim() === '') return;
    setError(null);
    setPending(true);
    onPendingChange?.(true);
    void start(handle).then((result) => {
      if ('url' in result) {
        window.location.assign(result.url);
        return;
      }
      setError(result.error);
      setPending(false);
      onPendingChange?.(false);
    });
  };

  return (
    <form
      className="flex flex-col gap-3"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <Field label="Bluesky handle" {...(error ? { error } : {})}>
        <Input
          type="text"
          inputMode="url"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          required
          placeholder="you.bsky.social"
          value={handle}
          disabled={pending}
          aria-invalid={error ? true : undefined}
          onChange={(e) => {
            setHandle(e.target.value);
          }}
        />
      </Field>
      <div className={actionsClassName}>
        {secondaryAction}
        <Button
          type="submit"
          controlSize={controlSize}
          variant="secondary"
          disabled={pending || disabled || handle.trim() === ''}
        >
          {pending ? 'Opening…' : 'Continue'}
        </Button>
      </div>
    </form>
  );
}
