'use client';

/**
 * `components` — names an ATProto account, for sign-in, Connected accounts, and Profile.
 *
 * @remarks
 * ATProto accounts live on many servers. Bluesky runs the largest, but anyone can run one. Most
 * people know their handle (`alice.bsky.social`, or a domain they own) and Docket finds the server
 * from it. Some know only their server. One field takes either: the server tries the value as a
 * handle first and, when it is a bare host that is no handle, as a server address, whose own
 * account picker then asks who they are. There is no mode to choose first.
 */
import { useFocusOnMount } from '@docket/ui/hooks';
import { Button, Field, Input, RichTooltip } from '@docket/ui/primitives';
import { type JSX, type ReactNode, useState } from 'react';

import { ATPROTO_HELP_URL, type AtprotoStartResult } from '@/lib/atproto-sign-in';

/** Props for {@link AtprotoHandleForm}. */
export interface AtprotoHandleFormProps {
  /** Accessible name for the form, e.g. "Sign in with ATProto". */
  readonly label: string;
  /** Start the flow; resolves to the URL to leave for, or copy to show. */
  readonly start: (account: string) => Promise<AtprotoStartResult>;
  /** A message from an earlier attempt, shown under the field. */
  readonly initialError: string | null;
  /** Button size: `xl` on the auth pages, `md` in settings. */
  readonly controlSize: 'md' | 'xl';
  /** Classes for the row that holds the actions. */
  readonly actionsClassName: string;
  /** Extra actions placed before Continue, such as Cancel or Back. */
  readonly secondaryAction?: ReactNode;
  /** Let Continue take the row's remaining width, as the auth pages do. */
  readonly fillSubmit?: boolean;
  /** The field's label, when the surrounding row names it better (Profile's "Username"). */
  readonly fieldLabel?: string;
  /** Whether to explain what the field takes. Off where the context already says it. */
  readonly describe?: boolean;
  /** The explanation under the field, when the context needs a different one. */
  readonly description?: string;
}

/** What the field takes, under it. The tooltip beside the label explains the rest. */
export const ATPROTO_FIELD_DESCRIPTION = 'Like you.bsky.social';

/**
 * The info button beside an ATProto field or username: what an ATProto account is, and a link to
 * the help article.
 */
export function AtprotoInfo(): JSX.Element {
  return (
    <RichTooltip
      label="About ATProto accounts"
      subhead="Your account in the Atmosphere"
      action={{ label: 'Learn more', href: ATPROTO_HELP_URL }}
    >
      Bluesky and other apps on ATProto share one kind of account. It belongs to you, so you can use
      it to sign in to Docket.
    </RichTooltip>
  );
}

/** The form's state and its submit action. */
interface AccountFormState {
  readonly value: string;
  readonly pending: boolean;
  readonly error: string | null;
  readonly change: (value: string) => void;
  readonly submit: () => void;
}

/** Hold the value, start the flow, and show what went wrong. */
function useAccountForm(
  start: AtprotoHandleFormProps['start'],
  initialError: string | null,
): AccountFormState {
  const [value, setValue] = useState('');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(initialError);

  const submit = (): void => {
    const account = value.trim();
    if (!account) return;
    setError(null);
    setPending(true);
    void start(account).then((result) => {
      if ('url' in result) {
        window.location.assign(result.url);
        return;
      }
      setError(result.error);
      setPending(false);
    });
  };

  return { value, pending, error, change: setValue, submit };
}

/** One field plus Continue; on success the browser leaves for the person's server. */
export function AtprotoHandleForm({
  label,
  start,
  initialError,
  controlSize,
  actionsClassName,
  secondaryAction,
  fillSubmit = false,
  fieldLabel = 'Handle or server',
  describe = true,
  description = ATPROTO_FIELD_DESCRIPTION,
}: AtprotoHandleFormProps): JSX.Element {
  const form = useAccountForm(start, initialError);
  // Both callers show this form because the person chose ATProto, and the handle is its only field.
  const handleRef = useFocusOnMount<HTMLInputElement>();

  return (
    <form
      className="flex flex-col gap-4"
      aria-label={label}
      onSubmit={(event) => {
        event.preventDefault();
        form.submit();
      }}
    >
      <Field
        label={fieldLabel}
        labelAccessory={<AtprotoInfo />}
        {...(form.error ? { error: form.error } : describe ? { description } : {})}
      >
        <Input
          ref={handleRef}
          type="text"
          inputMode="url"
          autoComplete="username"
          autoCapitalize="none"
          autoCorrect="off"
          spellCheck={false}
          placeholder="you.bsky.social"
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
          {...(fillSubmit ? { className: 'flex-1' } : {})}
          disabled={form.pending || form.value.trim() === ''}
        >
          {form.pending ? 'Opening your server…' : 'Continue'}
        </Button>
      </div>
    </form>
  );
}
