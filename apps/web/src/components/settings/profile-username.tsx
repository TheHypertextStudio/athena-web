'use client';

/**
 * `settings` — the Username row of Profile: the person's ATProto identity.
 *
 * @remarks
 * An account's ATProto DID is its identity, set once (docs/engineering/specs/atproto-sign-in.md).
 * The handle is the username and the server signs the person in; both belong to the person and
 * change on their server, so the row shows them in a read-only field they can copy from. The
 * person always sees their username. When the handle stops pointing back to their account, the
 * field still shows the one their DID claims, in the error state, with **Fix it** linking the
 * server where they fix it: until then other people can't find them by username.
 *
 * States:
 * - DID: the username with Copy, and the server they sign in through;
 * - DID whose handle no longer points back: the claimed username as an error, with **Fix it**;
 * - DID with no handle at all: an empty field and a link to their server to choose one;
 * - no DID: an empty field and **Use your ATProto account**, which opens the field in place;
 * - no DID and ATProto sign-in off: nothing, because there would be nothing to show or do.
 *
 * Arriving with `?atproto=adopt` (after "Already have a Docket account? Sign in" on the ATProto
 * sign-up screen) attaches the ATProto account this browser signed in with.
 */
import type { ProfileSettingsOut } from '@docket/identity-access/account-contract';
import { Check, Copy } from '@docket/ui/icons';
import { Button, IconButton, Skeleton } from '@docket/ui/primitives';
import { useQueryClient } from '@tanstack/react-query';
import { type JSX, useEffect } from 'react';

import { AtprotoInfo } from '@/components/atproto-handle-form';
import {
  ATPROTO_ADOPT_PARAM,
  adoptAtprotoPending,
  atprotoReturnError,
} from '@/lib/atproto-sign-in';
import { ownUsername, useOwnProfile } from '@/lib/own-profile';
import { usePublicConfig } from '@/lib/public-config';
import { queryKeys } from '@/lib/query-keys';
import { useCopyFeedback } from '@/lib/use-copy-feedback';

import { AtprotoLinkForm, type AtprotoLinkState, useAtprotoLinkState } from './atproto-link-form';
import { ReadOnlyField } from './read-only-field';

/** The tooltip beside the row's label that explains ATProto accounts. */
const INFO = <AtprotoInfo />;

/** Props for {@link ServerLink}. */
interface ServerLinkProps {
  readonly server: string;
}

/** The person's server, linked so they can manage their account there. */
function ServerLink({ server }: ServerLinkProps): JSX.Element {
  return (
    <a
      href={`https://${server}`}
      target="_blank"
      rel="noreferrer"
      translate="no"
      className="text-primary text-label-large underline-offset-2 hover:underline"
    >
      {server}
    </a>
  );
}

/** Props for {@link UsernameNote}. */
interface UsernameNoteProps {
  readonly profile: ProfileSettingsOut;
}

/** Under the field: where they sign in, or where to choose a username. */
function UsernameNote({ profile }: UsernameNoteProps): JSX.Element | null {
  const { handle, server } = profile;
  if (handle) {
    return server ? (
      <>
        Signs in through <ServerLink server={server} />
      </>
    ) : null;
  }
  const where = server ? (
    <>
      {' '}
      on <ServerLink server={server} />
    </>
  ) : null;
  return <>Choose a username{where}.</>;
}

/** The error under a username that no longer points to the account. */
const DISCONNECTED =
  'This username no longer points to your account, so people can’t find you by it.';

/** Props for {@link FixUsername}. */
interface FixUsernameProps {
  readonly server: string;
}

/** Opens the person's server, where they point their username back at their account. */
function FixUsername({ server }: FixUsernameProps): JSX.Element {
  return (
    <Button asChild variant="secondary">
      <a
        href={`https://${server}`}
        target="_blank"
        rel="noreferrer"
        aria-label={`Fix it on ${server}`}
      >
        Fix it
      </a>
    </Button>
  );
}

/** Props for {@link CopyUsername}. */
interface CopyUsernameProps {
  readonly text: string;
}

/** Copies the username, acknowledging it with a check and a live-region announcement. */
function CopyUsername({ text }: CopyUsernameProps): JSX.Element {
  const { state, announcement, copyText } = useCopyFeedback({
    copiedMessage: 'Username copied.',
  });
  return (
    <>
      <IconButton
        label="Copy username"
        controlSize="md"
        onClick={() => {
          void copyText(text);
        }}
      >
        {state === 'copied' ? (
          <Check aria-hidden className="text-primary size-4" />
        ) : (
          <Copy aria-hidden className="size-4" />
        )}
      </IconButton>
      <span aria-live="polite" aria-atomic="true" className="sr-only">
        {announcement}
      </span>
    </>
  );
}

/** Props for {@link IdentityRow}. */
interface IdentityRowProps {
  readonly profile: ProfileSettingsOut;
}

/** The row for an account whose identity is a DID. */
function IdentityRow({ profile }: IdentityRowProps): JSX.Element {
  const username = ownUsername(profile);
  const text = username ? `@${username}` : '';
  // A claimed handle that no longer points back is the one state that needs the person.
  const disconnected = !profile.handle && Boolean(profile.claimedHandle);
  if (disconnected) {
    return (
      <ReadOnlyField
        testId="profile-username"
        label="Username"
        labelAccessory={INFO}
        value={text}
        error={DISCONNECTED}
        {...(profile.server ? { action: <FixUsername server={profile.server} /> } : {})}
      />
    );
  }
  return (
    <ReadOnlyField
      testId="profile-username"
      label="Username"
      labelAccessory={INFO}
      value={text}
      placeholder="No username"
      description={<UsernameNote profile={profile} />}
      {...(text ? { action: <CopyUsername text={text} /> } : {})}
    />
  );
}

/**
 * Attach the ATProto account this browser signed in with, when Profile is reached with
 * `?atproto=adopt`. A failure opens the link form with the reason.
 */
function useAdoptOnArrival(link: AtprotoLinkState): void {
  const queryClient = useQueryClient();
  const { fail } = link;
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get(ATPROTO_ADOPT_PARAM) !== 'adopt') return;
    url.searchParams.delete(ATPROTO_ADOPT_PARAM);
    window.history.replaceState(window.history.state, '', url);
    void adoptAtprotoPending().then((code) => {
      const message = atprotoReturnError(code);
      if (message) fail(message);
      void queryClient.invalidateQueries({ queryKey: queryKeys.profile() });
    });
  }, [fail, queryClient]);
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
  useAdoptOnArrival(link);
  if (own.pending) {
    return (
      <div className="flex flex-col gap-1.5">
        <Skeleton className="h-5 w-24" />
        <Skeleton className="h-10 w-full" />
      </div>
    );
  }
  const profile = own.profile;
  if (profile?.did) return <IdentityRow profile={profile} />;
  if (!(config?.oauthProviders ?? []).includes('atproto')) return null;

  // The field takes the row's place under the same label, so the row says what it sets.
  if (link.showing) {
    return (
      <div data-testid="profile-username">
        <AtprotoLinkForm fieldLabel="Username" initialError={link.error} onCancel={link.close} />
      </div>
    );
  }
  return (
    <ReadOnlyField
      testId="profile-username"
      label="Username"
      labelAccessory={INFO}
      value=""
      placeholder="Not set"
      action={
        <Button type="button" variant="secondary" controlSize="md" onClick={link.open}>
          Use your ATProto account
        </Button>
      }
    />
  );
}
