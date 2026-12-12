'use client';

import {
  type ProfileSettingsOut,
  type ProfileSettingsUpdate,
  realEmail,
} from '@docket/identity-access/account-contract';
import type { JSX } from 'react';
import { useEffect, useState } from 'react';
import { useSession } from '@/lib/auth-client';
import { PersonalPreferenceSections } from '@/components/settings/personal-preference-sections';
import { ProfileUsername } from '@/components/settings/profile-username';
import { ReadOnlyField } from '@/components/settings/read-only-field';
import { SettingsImagePicker } from '@/components/settings/settings-image-picker';
import { api } from '@/lib/api';
import { unwrap, useApiMutation } from '@/lib/query';
import { useDebouncedAutosave } from '@/lib/use-debounced-autosave';
import { Button, Field, Input } from '@docket/ui/primitives';
import Link from '@/components/docket-link';
import { personalSectionHref } from '@/components/settings/settings-registry';
import { SettingRowStatus } from '@/components/settings/setting-row-status';
import { SettingsGroup } from '@/components/settings/settings-group';
import { SETTINGS_NODES } from '@/components/settings/settings-capabilities';
import { SettingsSectionPage } from '@/components/settings/settings-section-page';

/** The signed-in user's profile destination. */
export default function GlobalProfileSettingsPage(): JSX.Element {
  const { data: session, isPending, refetch } = useSession();
  const [name, setName] = useState('');
  const [image, setImage] = useState('');
  const [baseline, setBaseline] = useState({ name: '', image: '' });
  const [nameError, setNameError] = useState<string | null>(null);

  useEffect(() => {
    if (!session?.user) return;
    const next = { name: session.user.name, image: session.user.image ?? '' };
    setName(next.name);
    setImage(next.image);
    setBaseline(next);
  }, [session?.user]);

  const save = useApiMutation<ProfileSettingsOut, ProfileSettingsUpdate>({
    mutationFn: (json) =>
      unwrap(() => api.v1.me.account.profile.$patch({ json }), 'Could not save your profile.'),
    failureTitle: 'Could not save your profile.',
    onSuccess: (profile) => {
      const next = { name: profile.name, image: profile.image ?? '' };
      setName(next.name);
      setImage(next.image);
      setBaseline(next);
      void refetch();
    },
  });

  // Autosave replaces the former hand-rolled `commitName` dirty-check: the field persists on a
  // quiet debounce once it differs from what's loaded, and never on mount or for an unchanged
  // value — the same seam every other autosaving field in the app now shares.
  useDebouncedAutosave({
    value: name.trim(),
    baseline: baseline.name,
    ready: Boolean(session),
    save: (trimmed) => {
      if (!trimmed) {
        setNameError('Your name cannot be empty.');
        return;
      }
      setNameError(null);
      save.mutate({ name: trimmed });
    },
  });

  function commitImage(next: string): void {
    if (next.trim() === baseline.image) return;
    save.mutate({ image: next.startsWith('data:image/') ? next : null });
  }

  if (!session) return <SettingsSectionPage sectionKey="profile" loading={isPending} />;
  return (
    <SettingsSectionPage sectionKey="profile" loading={isPending}>
      <SettingsGroup
        capability={SETTINGS_NODES.profileIdentity}
        action={<SettingRowStatus pending={save.isPending} saved={save.isSuccess} />}
      >
        <Field label="Name" {...(nameError === null ? {} : { error: nameError })}>
          <Input
            value={name}
            maxLength={120}
            aria-invalid={nameError ? true : undefined}
            onChange={(event) => {
              setName(event.target.value);
              setNameError(null);
            }}
          />
        </Field>
        <SettingsImagePicker
          label="Profile photo"
          value={image}
          fallback={(name.trim()[0] ?? realEmail(session.user.email)?.[0] ?? '?').toUpperCase()}
          onChange={(value) => {
            setImage(value);
            commitImage(value);
          }}
        />
        <ProfileUsername />
        <ProfileEmail email={session.user.email} />
      </SettingsGroup>
      <PersonalPreferenceSections />
    </SettingsSectionPage>
  );
}

/** Props for {@link ProfileEmail}. */
interface ProfileEmailProps {
  /** The account's stored address; a placeholder for an account without one. */
  readonly email: string;
}

/**
 * The sign-in email, read-only like the username: it changes from Security, behind confirmation.
 * An account created with an ATProto account may have none yet, so the row offers to add one.
 */
function ProfileEmail({ email }: ProfileEmailProps): JSX.Element {
  const address = realEmail(email);
  return (
    <ReadOnlyField
      label="Email"
      value={address ?? ''}
      placeholder="Not added"
      action={
        <Button asChild variant="secondary" controlSize="md">
          <Link
            href={`${personalSectionHref('security')}#settings-${SETTINGS_NODES.profileEmail.id}`}
          >
            {address ? 'Change' : 'Add email'}
          </Link>
        </Button>
      }
    />
  );
}
