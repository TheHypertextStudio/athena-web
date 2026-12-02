/**
 * `@docket/api` — per-user mention recency and frequency ledger (`mention_usage`).
 *
 * @remarks
 * Persists only the caller's own `(canonicalKey, useCount, lastUsedAt)` counters so ranking a
 * user's `@` picker never leaks titles or metadata about resources they did not already see.
 */
import { db, mentionUsage } from '@docket/db';
import { and, eq, sql } from 'drizzle-orm';

/** Usage frequency and recency tracked for one canonical mention target. */
export interface MentionUsageEntry {
  /** Number of times the user has selected or used this target. */
  readonly useCount: number;
  /** Timestamp of the user's most recent selection. */
  readonly lastUsedAt: Date;
}

/** Result returned after recording one mention usage event. */
export interface MentionUsageRecord {
  /** Canonical key of the recorded mention target. */
  readonly canonicalKey: string;
  /** Updated cumulative usage count for this user and organization. */
  readonly useCount: number;
}

/**
 * Record one mention selection for a user inside an organization.
 *
 * @param userId - Authenticated user id.
 * @param orgId - Organization id where the mention occurred.
 * @param canonicalKey - Canonical mention target key (`docket:<kind>:<id>` or external key).
 * @returns The canonical key and its updated cumulative use count.
 */
export async function recordMentionUsage(
  userId: string,
  orgId: string,
  canonicalKey: string,
): Promise<MentionUsageRecord> {
  const now = new Date();
  const rows = await db
    .insert(mentionUsage)
    .values({
      userId,
      organizationId: orgId,
      canonicalKey,
      useCount: 1,
      lastUsedAt: now,
    })
    .onConflictDoUpdate({
      target: [mentionUsage.userId, mentionUsage.organizationId, mentionUsage.canonicalKey],
      set: {
        useCount: sql`${mentionUsage.useCount} + 1`,
        lastUsedAt: now,
      },
    })
    .returning({
      canonicalKey: mentionUsage.canonicalKey,
      useCount: mentionUsage.useCount,
    });
  const row = rows[0];
  /* v8 ignore next -- @preserve defensive: insert/update always returns a row */
  if (!row) throw new Error('Mention usage upsert returned no row');
  return row;
}

/**
 * Load a caller's per-organization mention usage counters keyed by canonical key.
 *
 * @param userId - Authenticated user id.
 * @param orgId - Organization id to scope usage counters to.
 * @returns Map from canonical key to `{ useCount, lastUsedAt }`.
 */
export async function loadMentionUsageMap(
  userId: string,
  orgId: string,
): Promise<Map<string, MentionUsageEntry>> {
  const rows = await db
    .select({
      canonicalKey: mentionUsage.canonicalKey,
      useCount: mentionUsage.useCount,
      lastUsedAt: mentionUsage.lastUsedAt,
    })
    .from(mentionUsage)
    .where(and(eq(mentionUsage.userId, userId), eq(mentionUsage.organizationId, orgId)));
  return new Map(
    rows.map((row) => [row.canonicalKey, { useCount: row.useCount, lastUsedAt: row.lastUsedAt }]),
  );
}
