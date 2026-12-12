'use client';

/**
 * "Possibly the same person" suggestions on a profile, for people who can combine records.
 *
 * @remarks
 * The server lists other people who share an email address or phone number with this one,
 * including a recorded email that matches someone's sign-in address. Each suggestion only opens a
 * path to the existing consolidation review; nothing is combined from here. An accountless record
 * is the one that folds in, because the server keeps account-backed records, so the review is
 * offered from whichever side of the pair can start it.
 */
import { Text } from '@docket/ui/primitives';
import Link from '@/components/docket-link';
import type { JSX } from 'react';

import { useApiQuery } from '@/lib/query';

import { possibleDuplicatesQuery, type PersonContactMatch } from './people-queries';

/** Props for {@link PersonDuplicateSuggestions}. */
export interface PersonDuplicateSuggestionsProps {
  readonly orgId: string;
  readonly actorId: string;
}

/** Describe why a suggestion was made, in the words a person would use. */
function reason(match: PersonContactMatch): string {
  return match.kind === 'email' ? `same email, ${match.value}` : `same phone, ${match.value}`;
}

/**
 * List people who may be duplicates of this one, linking each to their profile.
 *
 * @param props - The {@link PersonDuplicateSuggestionsProps}.
 * @returns the suggestions, or nothing when there are none.
 */
export function PersonDuplicateSuggestions({
  orgId,
  actorId,
}: PersonDuplicateSuggestionsProps): JSX.Element | null {
  const duplicates = useApiQuery(possibleDuplicatesQuery(orgId, actorId));
  const matches: readonly PersonContactMatch[] = duplicates.data?.matches ?? [];
  if (matches.length === 0) return null;

  return (
    <section
      aria-label="Possible duplicates"
      className="bg-surface-container-low flex flex-col gap-2 rounded-xl p-4"
    >
      <Text as="h2" token="title-small">
        This might be the same person as
      </Text>
      <ul className="flex flex-col gap-1">
        {matches.map((match) => (
          <li
            key={`${match.actorId}:${match.kind}:${match.value}`}
            className="flex flex-wrap gap-x-2"
          >
            <Link
              href={`/orgs/${orgId}/people/${match.actorId}`}
              className="text-primary text-body-medium focus-visible:ring-ring rounded-md outline-none focus-visible:ring-2"
            >
              {match.displayName}
            </Link>
            <Text as="span" token="body-medium" tone="muted">
              {reason(match)}
            </Text>
          </li>
        ))}
      </ul>
      <Text as="p" token="body-medium" tone="muted">
        Nothing changes unless you combine them with Combine duplicate person below.
      </Text>
    </section>
  );
}
