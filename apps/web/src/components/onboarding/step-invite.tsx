'use client';

/**
 * `onboarding/step-invite` — queue teammate invitations during team onboarding.
 */
import { X } from '@docket/ui/icons/x';
import { Button, Input, Surface, Text } from '@docket/ui/primitives';
import { type JSX, type SubmitEvent, useState } from 'react';

/** Props for {@link StepInvite}. */
export interface StepInviteProps {
  /** Queued teammate email addresses to invite when continuing. */
  readonly emails: readonly string[];
  /** Add a valid teammate email to the queue. */
  readonly onAdd: (email: string) => void;
  /** Remove a queued email by index. */
  readonly onRemove: (index: number) => void;
}

interface QueuedInviteListProps {
  readonly emails: readonly string[];
  readonly onRemove: (index: number) => void;
}

function QueuedInviteList({ emails, onRemove }: QueuedInviteListProps): JSX.Element {
  if (emails.length === 0) {
    return (
      <Text as="p" token="body-medium" tone="muted">
        You can also invite teammates later from Settings → People.
      </Text>
    );
  }
  return (
    <ul className="space-y-2" aria-label="Queued invitations">
      {emails.map((email, index) => (
        <li key={email}>
          <Surface
            tone="card"
            shape="medium"
            pad="comfortable"
            className="flex items-center justify-between gap-3"
          >
            <Text as="span" token="body-medium">
              {email}
            </Text>
            <Button
              type="button"
              variant="ghost"
              iconOnly
              controlSize="sm"
              aria-label={`Remove ${email}`}
              onClick={() => {
                onRemove(index);
              }}
            >
              <X aria-hidden="true" />
            </Button>
          </Surface>
        </li>
      ))}
    </ul>
  );
}

/**
 * Team invitation step allowing one or more teammates to be invited before finishing setup.
 */
export function StepInvite({ emails, onAdd, onRemove }: StepInviteProps): JSX.Element {
  const [draft, setDraft] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);

  function handleAdd(event: SubmitEvent): void {
    event.preventDefault();
    const cleaned = draft.trim().toLowerCase();
    if (!cleaned.includes('@')) {
      setLocalError('Enter a valid email address.');
      return;
    }
    if (emails.includes(cleaned)) {
      setLocalError('That teammate is already on your invite list.');
      return;
    }
    setLocalError(null);
    onAdd(cleaned);
    setDraft('');
  }

  return (
    <div className="max-w-lg space-y-4">
      <form onSubmit={handleAdd} className="flex items-start gap-2" noValidate>
        <div className="flex-1 space-y-1">
          <label htmlFor="invite-email" className="sr-only">
            Teammate email
          </label>
          <Input
            id="invite-email"
            type="email"
            value={draft}
            onChange={(event) => {
              setDraft(event.target.value);
              if (localError) setLocalError(null);
            }}
            placeholder="teammate@company.com"
          />
          {localError ? (
            <Text as="p" token="body-medium" tone="error" role="alert">
              {localError}
            </Text>
          ) : null}
        </div>
        <Button type="submit" variant="secondary">
          Add
        </Button>
      </form>
      <QueuedInviteList emails={emails} onRemove={onRemove} />
    </div>
  );
}
