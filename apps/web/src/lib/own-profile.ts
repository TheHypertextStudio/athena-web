'use client';

/**
 * `lib/own-profile` — the signed-in person's profile read, shared by every surface that shows
 * their own identity (Profile settings, the account menu).
 *
 * @remarks
 * The session carries the name, email, and photo. The username (the verified handle of the
 * person's ATProto account) is resolved by the API, so it comes from `GET /v1/me/account/profile`.
 * One query key keeps the surfaces in agreement.
 */
import type { ProfileSettingsOut } from '@docket/identity-access/account-contract';

import { api } from '@/lib/api';
import { STALE, apiQueryOptions, queryKeys, useApiQuery } from '@/lib/query';

/** The person's own profile read. */
export interface OwnProfile {
  /** The profile, or undefined until it loads (or when it failed). */
  readonly profile: ProfileSettingsOut | undefined;
  /** True until the first response. */
  readonly pending: boolean;
}

/** Read the person's own profile. */
export function useOwnProfile(): OwnProfile {
  const query = useApiQuery(
    apiQueryOptions(
      queryKeys.profile(),
      () => api.v1.me.account.profile.$get(),
      'Could not load your profile.',
      // Standard, not static: the username can change on the person's server, and a link that
      // returns to Docket must show its handle on arrival.
      { staleTime: STALE.standard },
    ),
  );
  return { profile: query.data, pending: query.isPending };
}

/**
 * The username the person should see for themselves: their verified handle, else the handle their
 * DID document claims while it fails to verify. Other people only ever see the verified one.
 *
 * @param profile - The own-profile read, if loaded.
 * @returns The handle, or null when the account has none.
 */
export function ownUsername(profile: ProfileSettingsOut | undefined): string | null {
  return profile?.handle ?? profile?.claimedHandle ?? null;
}
