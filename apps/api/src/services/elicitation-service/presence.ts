/**
 * `@docket/api` — Athena focus presence tracking for deciding whether an elicitation is live.
 *
 * @remarks
 * Presence is recorded by the surface and read at raise time, so "the user is easily accessible"
 * is a fact about the moment the question was asked rather than a later guess.
 */
import { athenaPresence, db } from '@docket/db';
import { eq } from 'drizzle-orm';

import { ATHENA_PRESENCE_WINDOW_MS } from './types';

/** Snapshot of whether a person is currently watching Athena and when they were last focused. */
export interface AthenaPresenceStatus {
  readonly live: boolean;
  readonly lastSeenAt: Date | null;
}

/**
 * Record that a person is (or is no longer) watching Athena.
 *
 * @remarks
 * One upserted row per person, never an append-only log: this is a current state used to decide
 * whether one question is live, and keeping a history of when someone was at their desk would be
 * surveillance rather than a feature.
 *
 * @param userId - The watching person.
 * @param focused - True while the Athena surface is open AND the document has focus.
 * @param now - The clock; injected so tests can fast-forward.
 */
export async function recordAthenaPresence(
  userId: string,
  focused: boolean,
  now: Date = new Date(),
): Promise<void> {
  await db
    .insert(athenaPresence)
    .values({ userId, focusedAt: focused ? now : null, seenAt: now })
    .onConflictDoUpdate({
      target: athenaPresence.userId,
      set: { focusedAt: focused ? now : null, seenAt: now, updatedAt: now },
    });
}

/**
 * Check whether a question raised right now would be treated as live for this person.
 *
 * @param userId - The person who would be asked.
 * @param now - The clock; injected so tests can fast-forward.
 * @returns The liveness verdict and the moment it was derived from.
 */
export async function readAthenaPresence(
  userId: string,
  now: Date = new Date(),
): Promise<AthenaPresenceStatus> {
  const rows = await db
    .select({ focusedAt: athenaPresence.focusedAt })
    .from(athenaPresence)
    .where(eq(athenaPresence.userId, userId))
    .limit(1);
  const focusedAt = rows[0]?.focusedAt ?? null;
  const live =
    focusedAt !== null && now.getTime() - focusedAt.getTime() <= ATHENA_PRESENCE_WINDOW_MS;
  return { live, lastSeenAt: focusedAt };
}
