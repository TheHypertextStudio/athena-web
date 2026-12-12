'use client';

/**
 * "Add a person" — record someone the workspace tracks who has no Docket account.
 *
 * @remarks
 * The sibling of inviting by email, and deliberately the *shorter* of the two flows: only a name is
 * required. A volunteer coordinator adding twelve Saturday volunteers should not have to invent
 * twelve email addresses, and the people they add are assignable the moment they exist. Affiliation,
 * email, and phone sit behind an optional disclosure for the vendor or partner contact whose details
 * are the reason for recording them.
 *
 * The copy avoids framing the person as incomplete. They are not a "pending" or "unregistered"
 * member awaiting an upgrade — they are a person this workspace tracks, and the dialog says so.
 * Inviting them to sign in later is offered as an equal alternative, not as the real path.
 *
 * A focused modal dialog rather than an inline form, matching every other create flow.
 */
import {
  Button,
  Dialog,
  DialogClose,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  Field,
  Input,
  Text,
} from '@docket/ui/primitives';
import { type JSX, useCallback, useEffect, useState } from 'react';

import { userErrorMessage } from '@/lib/problem';

import { type AddPersonInput, useAddPerson } from './people-queries';

/** Props for {@link AddPersonDialog}. */
export interface AddPersonDialogProps {
  /** The workspace the person is added to. */
  readonly orgId: string;
  /** Whether the dialog is open (the host surface owns this state). */
  readonly open: boolean;
  /** Report an open-state change (Esc, backdrop, Cancel, or success). */
  readonly onOpenChange: (open: boolean) => void;
}

/** The optional details the dialog collects. */
interface OptionalDetails {
  readonly affiliation: string;
  readonly email: string;
  readonly phone: string;
}

const NO_DETAILS: OptionalDetails = { affiliation: '', email: '', phone: '' };

/** Turn the optional fields into the request's affiliation and contact list. */
function detailsInput(details: OptionalDetails): Pick<AddPersonInput, 'affiliation' | 'contacts'> {
  const contacts = [
    { kind: 'email' as const, value: details.email.trim() },
    { kind: 'phone' as const, value: details.phone.trim() },
  ].filter((contact) => contact.value.length > 0);
  const affiliation = details.affiliation.trim();
  return { ...(affiliation ? { affiliation } : {}), contacts };
}

/** The disclosure holding affiliation, email, and phone. */
function OptionalDetailFields({
  details,
  disabled,
  onChange,
}: {
  readonly details: OptionalDetails;
  readonly disabled: boolean;
  readonly onChange: (details: OptionalDetails) => void;
}): JSX.Element {
  const [shown, setShown] = useState(false);
  if (!shown) {
    return (
      <Button
        type="button"
        variant="ghost"
        className="self-start"
        disabled={disabled}
        onClick={() => {
          setShown(true);
        }}
      >
        Add affiliation, email, or phone
      </Button>
    );
  }
  const field = (key: keyof OptionalDetails, label: string, type: string, placeholder: string) => (
    <Field label={label}>
      <Input
        type={type}
        value={details[key]}
        placeholder={placeholder}
        disabled={disabled}
        maxLength={key === 'affiliation' ? 120 : 254}
        onChange={(event) => {
          onChange({ ...details, [key]: event.target.value });
        }}
      />
    </Field>
  );
  return (
    <>
      {field('affiliation', 'Affiliation', 'text', 'Acme Catering')}
      {field('email', 'Email', 'email', 'priya@example.com')}
      {field('phone', 'Phone', 'tel', '+1 415 555 0100')}
      <Text as="p" token="body-medium" tone="muted">
        For your workspace&apos;s records. Docket never sends to these.
      </Text>
    </>
  );
}

/** The dialog's form state: fields, request identity, and submission. */
function useAddPersonForm(orgId: string, open: boolean, onOpenChange: (open: boolean) => void) {
  const [name, setName] = useState('');
  const [details, setDetails] = useState<OptionalDetails>(NO_DETAILS);
  const [requestId, setRequestId] = useState(() => crypto.randomUUID());
  const [error, setError] = useState<string | null>(null);
  const addPerson = useAddPerson(orgId);

  // Each opening represents a new person; retries within it reuse the same request identity.
  useEffect(() => {
    if (!open) return;
    setName('');
    setDetails(NO_DETAILS);
    setRequestId(crypto.randomUUID());
    setError(null);
  }, [open]);

  const busy = addPerson.isPending;
  const canSubmit = name.trim().length > 0 && !busy;

  const submit = useCallback(async (): Promise<void> => {
    if (!canSubmit) return;
    setError(null);
    try {
      await addPerson.mutateAsync({
        displayName: name.trim(),
        requestId,
        ...detailsInput(details),
      });
      onOpenChange(false);
    } catch (caught) {
      setError(userErrorMessage(caught, 'Could not add this person.'));
    }
  }, [addPerson, name, details, requestId, onOpenChange, canSubmit]);

  return {
    name,
    setName,
    details,
    setDetails,
    setRequestId,
    error,
    setError,
    busy,
    canSubmit,
    submit,
  };
}

/**
 * The add-a-person dialog.
 *
 * @param props - The {@link AddPersonDialogProps}.
 * @returns the rendered dialog.
 */
export function AddPersonDialog({ orgId, open, onOpenChange }: AddPersonDialogProps): JSX.Element {
  const {
    name,
    setName,
    details,
    setDetails,
    setRequestId,
    error,
    setError,
    busy,
    canSubmit,
    submit,
  } = useAddPersonForm(orgId, open, onOpenChange);

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (busy) return;
        onOpenChange(next);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Add a person</DialogTitle>
          <DialogDescription>
            Creates a person record. No invitation will be sent. They can be assigned work, lead
            projects, and own initiatives.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <form
            className="flex flex-col gap-4"
            onSubmit={(event) => {
              event.preventDefault();
              void submit();
            }}
          >
            <Field label="Name">
              <Input
                controlSize="lg"
                value={name}
                autoFocus
                autoComplete="off"
                placeholder="Priya Raman"
                disabled={busy}
                maxLength={120}
                onChange={(event) => {
                  setName(event.target.value);
                  setRequestId(crypto.randomUUID());
                  setError(null);
                }}
              />
            </Field>
            <OptionalDetailFields
              details={details}
              disabled={busy}
              onChange={(next) => {
                setDetails(next);
                setRequestId(crypto.randomUUID());
              }}
            />

            {error ? (
              <Text as="p" role="alert" token="body-medium" tone="error">
                {error}
              </Text>
            ) : null}
          </form>
        </DialogBody>

        <DialogFooter>
          <DialogClose className="focus-visible:ring-ring text-on-surface-variant hover:bg-surface-container-high text-label-large rounded-md px-3 py-1.5 outline-none focus-visible:ring-1">
            Cancel
          </DialogClose>
          <Button
            type="button"
            controlSize="lg"
            disabled={!canSubmit}
            onClick={() => {
              void submit();
            }}
          >
            {busy ? 'Adding…' : 'Add person'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
