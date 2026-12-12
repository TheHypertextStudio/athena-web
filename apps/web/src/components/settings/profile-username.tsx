'use client';

/**
 * `settings` — the Username row of Profile: the person's ATProto identity.
 *
 * @remarks
 * An account's ATProto DID is its identity, set once (docs/engineering/specs/atproto-sign-in.md).
 * The handle is the username and the server signs the person in; both belong to the person, so
 * this row shows them and never edits them. The DID itself never shows.
 *
 * States:
 * - DID with a verified handle: the handle (press to copy) and the server that signs them in;
 * - DID whose handle no longer verifies: a plain statement, and a link to their server to fix it;
 * - no DID: **Use your ATProto account**, which turns the row into the field in place;
 * - no DID and ATProto sign-in off: nothing, because there would be nothing to show or do.
 */
import type { ProfileSettingsOut } from '@docket/identity-access/account-contract';
import { Button, Skeleton, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { CopyableHandle } from '@/components/people/person-handle';
import { useOwnProfile } from '@/lib/own-profile';
import { usePublicConfig } from '@/lib/public-config';

import { AtprotoLinkForm, useAtprotoLinkState } from './atproto-link-form';

/** The label every state of the row shares. */
function RowLabel(): JSX.Element {
  return <p className="text-on-surface-variant text-body-medium">Username</p>;
}

/** Props for {@link ServerLine}. */
interface ServerLineProps {
  /** The server host, or null when the DID document names none. */
  readonly server: string | null;
}

/** Which server signs the person in, linked so they can manage their account there. */
function ServerLine({ server }: ServerLineProps): JSX.Element | null {
  if (!server) return null;
  return (
    <Text as="p" token="body-medium" tone="muted">
      Signs in through{' '}
      <a
        href={`https://${server}`}
        target="_blank"
        rel="noreferrer"
        translate="no"
        className="text-on-surface text-label-large underline-offset-2 hover:underline"
      >
        {server}
      </a>
    </Text>
  );
}

/** Props for {@link IdentityRow}. */
interface IdentityRowProps {
  readonly profile: ProfileSettingsOut;
}

/** The row for an account whose identity is a DID. */
function IdentityRow({ profile }: IdentityRowProps): JSX.Element {
  return (
    <div className="flex flex-col gap-1 pt-4" data-testid="profile-username">
      <RowLabel />
      {profile.handle ? (
        <div className="flex min-h-8 items-center">
          <CopyableHandle handle={profile.handle} className="text-label-large text-on-surface" />
        </div>
      ) : (
        <Text as="p" token="body-medium">
          Your handle no longer points to this account. Fix it on your server.
        </Text>
      )}
      <ServerLine server={profile.server} />
    </div>
  );
}

/**
 * The Username row.
 *
 * @returns The row, or null when there is nothing to show or do.
 */
export function ProfileUsername(): JSX.Element | null {
  const { data: config } = usePublicConfig();
  const own = useOwnProfile();
  const link = useAtprotoLinkState();
  if (own.pending) {
    return (
      <div className="flex flex-col gap-1 pt-4">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-5 w-40" />
      </div>
    );
  }
  const profile = own.profile;
  if (profile?.did) return <IdentityRow profile={profile} />;
  if (!(config?.oauthProviders ?? []).includes('atproto')) return null;

  // The field takes the row's place under the same label, so the row says what it sets.
  if (link.showing) {
    return (
      <div className="pt-4" data-testid="profile-username">
        <AtprotoLinkForm fieldLabel="Username" initialError={link.error} onCancel={link.close} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1 pt-4" data-testid="profile-username">
      <RowLabel />
      <div className="flex min-h-8 items-center justify-end">
        <Button type="button" variant="secondary" controlSize="md" onClick={link.open}>
          Use your ATProto account
        </Button>
      </div>
    </div>
  );
}
