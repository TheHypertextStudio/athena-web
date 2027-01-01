'use client';

/**
 * A person's title, affiliation, and contact details on their profile, with in-place editing.
 *
 * @remarks
 * These are workspace address-book details. They are shown the same way whether or not the person
 * signs in, they are never sent to, and they never link an account. The server returns no contact
 * details to viewers who cannot contribute, so guests see only title and affiliation.
 *
 * @see {@link file://../../../../../docs/engineering/specs/people.md}
 */
import { failureMessage } from '@/lib/failure-presentation';
import { Building, Mail, Phone, Trash2 } from '@docket/ui/icons';
import { Button, Field, IconButton, Input, Select, Text } from '@docket/ui/primitives';
import { type JSX, useState } from 'react';

import {
  type PersonContact,
  type PersonContactKind,
  type PersonProfile as FullPersonProfile,
  useUpdatePersonDetails,
} from './people-queries';

/** The most contact details one person can carry, matching the server. */
const MAX_CONTACTS = 10;

/** The parts of a profile this section reads. */
type PersonProfile = Pick<FullPersonProfile, 'actorId' | 'title' | 'affiliation' | 'contacts'>;

/** A contact row being edited; `key` keeps React rows stable while values change. */
interface DraftContact {
  readonly key: string;
  readonly kind: PersonContactKind;
  readonly value: string;
}

/** The editable state of the details form. */
interface DetailsDraft {
  readonly title: string;
  readonly affiliation: string;
  readonly contacts: readonly DraftContact[];
}

/** Props for {@link PersonDetails}. */
export interface PersonDetailsProps {
  readonly orgId: string;
  readonly profile: PersonProfile;
  /** Whether the viewer may edit the profile. */
  readonly canManage: boolean;
}

/** Start a draft from the saved profile. */
function draftFrom(profile: PersonProfile): DetailsDraft {
  return {
    title: profile.title ?? '',
    affiliation: profile.affiliation ?? '',
    contacts: profile.contacts.map((contact) => ({
      key: contact.id,
      kind: contact.kind,
      value: contact.value,
    })),
  };
}

/** A trimmed detail, or null when blank so the server clears it. */
function orNull(value: string): string | null {
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** The contact list the draft would save, without blank rows. */
function contactsFrom(draft: DetailsDraft): PersonContact[] {
  return draft.contacts
    .map((contact) => ({ kind: contact.kind, value: contact.value.trim() }))
    .filter((contact) => contact.value.length > 0);
}

/**
 * The details section of a person's profile.
 *
 * @param props - The {@link PersonDetailsProps}.
 * @returns the section, or nothing when there is nothing to show and nothing the viewer can add.
 */
export function PersonDetails({
  orgId,
  profile,
  canManage,
}: PersonDetailsProps): JSX.Element | null {
  const [draft, setDraft] = useState<DetailsDraft | null>(null);
  const hasDetails =
    profile.title !== null || profile.affiliation !== null || profile.contacts.length > 0;
  if (!hasDetails && !canManage) return null;

  return (
    <section aria-label="Details" className="flex flex-col gap-3">
      <div className="flex items-center gap-2">
        <Text as="h2" token="title-small" className="flex-1">
          Details
        </Text>
        {canManage && draft === null ? (
          <Button
            type="button"
            variant="ghost"
            onClick={() => {
              setDraft(draftFrom(profile));
            }}
          >
            {hasDetails ? 'Edit details' : 'Add details'}
          </Button>
        ) : null}
      </div>
      {draft === null ? (
        <DetailsView profile={profile} />
      ) : (
        <DetailsEditor
          orgId={orgId}
          actorId={profile.actorId}
          draft={draft}
          onChange={setDraft}
          onDone={() => {
            setDraft(null);
          }}
        />
      )}
    </section>
  );
}

/** The read-only list of a person's details. */
function DetailsView({ profile }: { readonly profile: PersonProfile }): JSX.Element {
  const lines = [profile.title, profile.affiliation].filter((line): line is string => !!line);
  if (lines.length === 0 && profile.contacts.length === 0) {
    return (
      <Text as="p" token="body-medium" tone="muted">
        No title, affiliation, email, or phone recorded.
      </Text>
    );
  }
  return (
    <ul className="flex flex-col gap-2">
      {lines.length > 0 ? (
        <li className="flex items-center gap-2">
          <Building aria-hidden="true" className="text-on-surface-variant size-4" />
          <Text as="span" token="body-medium">
            {lines.join(' · ')}
          </Text>
        </li>
      ) : null}
      {profile.contacts.map((contact) => (
        <li key={contact.id} className="flex min-w-0 items-center gap-2">
          {contact.kind === 'email' ? (
            <Mail aria-hidden="true" className="text-on-surface-variant size-4" />
          ) : (
            <Phone aria-hidden="true" className="text-on-surface-variant size-4" />
          )}
          <a
            data-native-navigation
            href={`${contact.kind === 'email' ? 'mailto' : 'tel'}:${contact.value}`}
            className="text-primary text-body-medium focus-visible:ring-ring min-w-0 truncate rounded-md outline-none focus-visible:ring-2"
          >
            {contact.value}
          </a>
          {contact.label ? (
            <Text as="span" token="body-medium" tone="muted">
              {contact.label}
            </Text>
          ) : null}
        </li>
      ))}
    </ul>
  );
}

/** Props for {@link DetailsEditor}. */
interface DetailsEditorProps {
  readonly orgId: string;
  readonly actorId: string;
  readonly draft: DetailsDraft;
  readonly onChange: (draft: DetailsDraft) => void;
  readonly onDone: () => void;
}

/** The form that edits title, affiliation, and contact details together. */
function DetailsEditor({
  orgId,
  actorId,
  draft,
  onChange,
  onDone,
}: DetailsEditorProps): JSX.Element {
  const save = useUpdatePersonDetails(orgId, actorId);
  const [error, setError] = useState<string | null>(null);
  const busy = save.isPending;

  async function submit(): Promise<void> {
    setError(null);
    try {
      await save.mutateAsync({
        title: orNull(draft.title),
        affiliation: orNull(draft.affiliation),
        contacts: contactsFrom(draft),
      });
      onDone();
    } catch (caught) {
      setError(failureMessage(caught, 'Could not save these details.'));
    }
  }

  return (
    <form
      className="bg-surface-container-low flex flex-col gap-4 rounded-xl p-4"
      onSubmit={(event) => {
        event.preventDefault();
        void submit();
      }}
    >
      <Field label="Title">
        <Input
          value={draft.title}
          maxLength={120}
          placeholder="Event coordinator"
          disabled={busy}
          onChange={(event) => {
            onChange({ ...draft, title: event.target.value });
          }}
        />
      </Field>
      <Field label="Affiliation" description="The organization or group they are with.">
        <Input
          value={draft.affiliation}
          maxLength={120}
          placeholder="Acme Catering"
          disabled={busy}
          onChange={(event) => {
            onChange({ ...draft, affiliation: event.target.value });
          }}
        />
      </Field>
      <ContactRows draft={draft} disabled={busy} onChange={onChange} />
      <Text as="p" token="body-medium" tone="muted">
        Contact details are for your workspace&apos;s records. Docket never sends anything to these
        contact details.
      </Text>
      {error ? (
        <Text as="p" role="alert" token="body-medium" tone="error">
          {error}
        </Text>
      ) : null}
      <div className="flex items-center justify-end gap-2">
        <Button type="button" variant="ghost" disabled={busy} onClick={onDone}>
          Cancel
        </Button>
        <Button type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save details'}
        </Button>
      </div>
    </form>
  );
}

/** The editable list of email addresses and phone numbers. */
function ContactRows({
  draft,
  disabled,
  onChange,
}: {
  readonly draft: DetailsDraft;
  readonly disabled: boolean;
  readonly onChange: (draft: DetailsDraft) => void;
}): JSX.Element {
  const replace = (key: string, next: Partial<DraftContact> | null): void => {
    onChange({
      ...draft,
      contacts: draft.contacts.flatMap((contact) => {
        if (contact.key !== key) return [contact];
        return next === null ? [] : [{ ...contact, ...next }];
      }),
    });
  };
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="text-label-large text-on-surface mb-1">Email and phone</legend>
      {draft.contacts.map((contact, index) => (
        <div key={contact.key} className="flex items-center gap-2">
          <Select
            aria-label={`Kind of contact ${String(index + 1)}`}
            value={contact.kind}
            disabled={disabled}
            onChange={(event) => {
              replace(contact.key, { kind: event.target.value as PersonContactKind });
            }}
            className="w-28 shrink-0"
          >
            <option value="email">Email</option>
            <option value="phone">Phone</option>
          </Select>
          <Input
            aria-label={contact.kind === 'email' ? 'Email address' : 'Phone number'}
            type={contact.kind === 'email' ? 'email' : 'tel'}
            value={contact.value}
            maxLength={254}
            disabled={disabled}
            onChange={(event) => {
              replace(contact.key, { value: event.target.value });
            }}
            className="min-w-0 flex-1"
          />
          <IconButton
            label="Remove"
            disabled={disabled}
            onClick={() => {
              replace(contact.key, null);
            }}
          >
            <Trash2 className="size-4" />
          </IconButton>
        </div>
      ))}
      {draft.contacts.length < MAX_CONTACTS ? (
        <Button
          type="button"
          variant="ghost"
          className="self-start"
          disabled={disabled}
          onClick={() => {
            onChange({
              ...draft,
              contacts: [...draft.contacts, { key: crypto.randomUUID(), kind: 'email', value: '' }],
            });
          }}
        >
          Add email or phone
        </Button>
      ) : null}
    </fieldset>
  );
}
