'use client';

/**
 * Suggest an existing person when someone types an invitee's email address.
 *
 * @remarks
 * If the address is already recorded on someone who does not sign in, the invitation should name
 * that person (`personActorId`) so their assignments and mentions stay with them when they accept.
 * This only offers the choice; the manager confirms it, because a recorded address is not proof
 * that the invitee is that person.
 */
import { Button, Text } from '@docket/ui/primitives';
import type { JSX } from 'react';

import { useApiQuery } from '@/lib/query';
import { useDebouncedValue } from '@/lib/use-debounced-value';

import { contactMatchesQuery, type PersonContactMatch } from './people-queries';

/** How long typing must pause before the address is looked up. */
const LOOKUP_DELAY_MS = 400;

/** A loose shape check so a half-typed address is not sent to the server. */
const PLAUSIBLE_EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Props for {@link InviteEmailMatch}. */
export interface InviteEmailMatchProps {
  readonly orgId: string;
  readonly email: string;
  /** The person already chosen for the invitation, if any. */
  readonly selectedActorId: string;
  readonly onSelect: (actorId: string) => void;
}

/**
 * Offer to attach the invitation to an accountless person who already has this email address.
 *
 * @param props - The {@link InviteEmailMatchProps}.
 * @returns the suggestion, or nothing when there is no unchosen match.
 */
export function InviteEmailMatch({
  orgId,
  email,
  selectedActorId,
  onSelect,
}: InviteEmailMatchProps): JSX.Element | null {
  const settled = useDebouncedValue(email.trim(), LOOKUP_DELAY_MS);
  const enabled = PLAUSIBLE_EMAIL.test(settled);
  const matches = useApiQuery({ ...contactMatchesQuery(orgId, settled), enabled });
  const candidates: readonly PersonContactMatch[] = enabled
    ? (matches.data?.matches ?? []).filter((match) => !match.hasAccount)
    : [];
  const match = candidates[0];
  if (!match || selectedActorId === match.actorId) return null;

  return (
    <div className="bg-surface-container-low flex flex-wrap items-center gap-2 rounded-xl p-3">
      <Text as="p" token="body-medium" className="min-w-0 flex-1">
        {match.displayName} already has this email in your workspace. Invite them so they keep their
        work?
      </Text>
      <Button
        type="button"
        variant="secondary"
        onClick={() => {
          onSelect(match.actorId);
        }}
      >
        Invite {match.displayName}
      </Button>
    </div>
  );
}
