'use client';

/**
 * `components` — names an ATProto account by handle or by server, for sign-in and Connected accounts.
 *
 * @remarks
 * ATProto accounts live on many servers. Bluesky runs the largest, but anyone can run one. Most
 * people know their handle (`alice.bsky.social`, or a domain they own) and Docket finds the server
 * from it. Some know only their server, or use one with its own account picker, so the form also
 * takes a server address. Both paths end on the person's own server, which asks them to approve
 * Docket.
 */
import { Button, ExclusiveChoice, Field, Input } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useState } from 'react';

import {
  type AtprotoAccountInput,
  type AtprotoStartResult,
  normalizeServerAddress,
} from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoHandleForm}. */
export interface AtprotoHandleFormProps {
  /** Accessible name for the form, e.g. "Sign in with ATProto". */
  readonly label: string;
  /** Start the flow; resolves to the URL to leave for, or copy to show. */
  readonly start: (account: string, kind: AtprotoAccountInput) => Promise<AtprotoStartResult>;
  /** A message from an earlier attempt, shown under the field. */
  readonly initialError: string | null;
  /** Button size: `xl` on the auth pages, `md` in settings. */
  readonly controlSize: 'md' | 'xl';
  /** Classes for the row that holds the actions. */
  readonly actionsClassName: string;
  /** Extra actions placed before Continue, such as Cancel. */
  readonly secondaryAction?: ReactNode;
}

/** What each way of naming the account asks for. */
const INPUTS: Readonly<
  Record<AtprotoAccountInput, { label: string; placeholder: string; description: string }>
> = {
  handle: {
    label: 'Handle',
    placeholder: 'you.bsky.social',
    description: 'Your handle on Bluesky or any other ATProto app.',
  },
  server: {
    label: 'Server address',
    placeholder: 'bsky.social',
    description: 'The server that hosts your account. It will ask you to choose an account.',
  },
};

const INVALID_SERVER = 'Enter a server address, such as bsky.social.';

/** The form's state and its submit action. */
interface AccountFormState {
  readonly kind: AtprotoAccountInput;
  readonly value: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly choose: (kind: AtprotoAccountInput) => void;
  readonly change: (value: string) => void;
  readonly submit: () => void;
}

/** Keep one value per input kind, validate a server address, and start the flow. */
function useAccountForm(
  start: AtprotoHandleFormProps['start'],
  initialError: string | null,
): AccountFormState {
  const [kind, setKind] = useState<AtprotoAccountInput>('handle');
  const [values, setValues] = useState<Record<AtprotoAccountInput, string>>({
    handle: '',
    server: '',
  });
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(initialError);
  const value = values[kind];

  const submit = (): void => {
    const account = kind === 'server' ? normalizeServerAddress(value) : value.trim();
    if (!account) {
      setError(kind === 'server' ? INVALID_SERVER : null);
      return;
    }
    setError(null);
    setPending(true);
    void start(account, kind).then((result) => {
      if ('url' in result) {
        window.location.assign(result.url);
        return;
      }
      setError(result.error);
      setPending(false);
    });
  };

  return {
    kind,
    value,
    pending,
    error,
    choose: (next) => {
      setKind(next);
      setError(null);
    },
    change: (next) => {
      setValues((current) => ({ ...current, [kind]: next }));
    },
    submit,
  };
}

/** A handle or server field plus Continue; on success the browser leaves for the person's server. */
export function AtprotoHandleForm({
  label,
  start,
  initialError,
  controlSize,
  actionsClassName,
  secondaryAction,
}: AtprotoHandleFormProps): JSX.Element {
  const form = useAccountForm(start, initialError);
  const input = INPUTS[form.kind];

  return (
    <form
      className="flex flex-col gap-4"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        form.submit();
      }}
    >
      <ExclusiveChoice
        label="Find your account by"
        value={form.kind}
        onValueChange={(next) => {
          form.choose(next === 'server' ? 'server' : 'handle');
        }}
        items={[
          { value: 'handle', label: 'Handle' },
          { value: 'server', label: 'Server' },
        ]}
        className="self-start"
      />
      <Field
        label={input.label}
        {...(form.error ? { error: form.error } : { description: input.description })}
      >
        <Input
          key={form.kind}
          type="text"
          inputMode="url"
          autoComplete={form.kind === 'handle' ? 'username' : 'url'}
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          autoFocus
          placeholder={input.placeholder}
          value={form.value}
          disabled={form.pending}
          aria-invalid={form.error ? true : undefined}
          onChange={(e) => {
            form.change(e.target.value);
          }}
        />
      </Field>
      <div className={actionsClassName}>
        {secondaryAction}
        <Button
          type="submit"
          controlSize={controlSize}
          variant={controlSize === 'xl' ? 'default' : 'secondary'}
          disabled={form.pending || form.value.trim() === ''}
        >
          {form.pending ? 'Opening your server…' : 'Continue'}
        </Button>
      </div>
    </form>
  );
}
