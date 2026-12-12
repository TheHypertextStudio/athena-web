'use client';

/**
 * `settings` — the Username row of Profile.
 *
 * @remarks
 * A Docket username is the handle of the person's ATProto account. The handle belongs to their
 * own server, so this row never edits it: it shows it (press to copy), and it links, relinks, or
 * replaces the account it comes from. The row is absent when ATProto sign-in is off and nothing is
 * linked, because there would be nothing to show and nothing to do.
 *
 * States:
 * - verified handle: the handle, and **Change**, which turns the row into the field in place;
 * - linked, handle no longer verifies: a plain statement of that, and **Link again**;
 * - nothing linked: **Add a username**.
 */
import type { IdentityOut } from '@docket/identity-access/identity-contract';
import { Button, Skeleton, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { CopyableHandle } from '@/components/people/person-handle';
import { api } from '@/lib/api';
import { useOwnProfile } from '@/lib/own-profile';
import { usePublicConfig } from '@/lib/public-config';
import { STALE, apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

import { AtprotoLinkForm, useAtprotoLinkState } from './atproto-link-form';

/** What the row knows about the person's username. */
interface UsernameState {
  readonly loading: boolean;
  /** The verified handle, or null. */
  readonly handle: string | null;
  /** Whether an ATProto account is linked, verified or not. */
  readonly linked: boolean;
  /** Whether new ATProto accounts can be linked on this deployment. */
  readonly available: boolean;
}

/** Read the handle from the profile and the linked account from Connected accounts. */
function useUsernameState(): UsernameState {
  const { data: config } = usePublicConfig();
  const own = useOwnProfile();
  const identitiesQ = useApiQuery(
    apiQueryOptions(
      queryKeys.identities(),
      () => api.v1.me.identities.$get(),
      'Could not load connected accounts.',
      { staleTime: STALE.static },
    ),
  );
  const identities: readonly IdentityOut[] = identitiesQ.data?.items ?? [];
  return {
    loading: own.pending || identitiesQ.isPending,
    handle: own.profile?.handle ?? null,
    linked: identities.some((identity) => identity.provider === 'atproto'),
    available: (config?.oauthProviders ?? []).includes('atproto'),
  };
}

/** The action that fits the state, by its label. */
function actionLabel({ handle, linked }: UsernameState): string {
  if (handle) return 'Change';
  return linked ? 'Link again' : 'Add a username';
}

/**
 * The Username row: the handle when there is one, and the way to add, relink, or change it.
 *
 * @returns The row, or null when there is nothing to show or do.
 */
export function ProfileUsername(): JSX.Element | null {
  const state = useUsernameState();
  const link = useAtprotoLinkState();
  if (state.loading) {
    return (
      <div className="flex flex-col gap-1 pt-4">
        <Skeleton className="h-4 w-20" />
        <Skeleton className="h-5 w-40" />
      </div>
    );
  }
  if (!state.linked && !state.available) return null;

  // Editing happens in place: the field takes the handle's spot under the same label, so the row
  // itself says what is being replaced.
  if (link.showing) {
    return (
      <div className="pt-4" data-testid="profile-username">
        <AtprotoLinkForm
          className=""
          fieldLabel="Username"
          describe={false}
          initialError={link.error}
          onCancel={link.close}
        />
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-1 pt-4" data-testid="profile-username">
      <p className="text-on-surface-variant text-body-medium">Username</p>
      <div className="flex min-h-8 items-center justify-between gap-3">
        {state.handle ? (
          <CopyableHandle handle={state.handle} className="text-label-large text-on-surface" />
        ) : state.linked ? (
          <Text as="p" token="body-medium">
            Your ATProto handle no longer points to this account.
          </Text>
        ) : (
          <span />
        )}
        {state.available ? (
          <Button type="button" variant="secondary" controlSize="md" onClick={link.open}>
            {actionLabel(state)}
          </Button>
        ) : null}
      </div>
    </div>
  );
}
