/**
 * `@docket/db` — Ambient Context Intelligence observation pipeline, canonical
 * event taxonomy, activity stream, narration, and daily digest enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/**
 * The canonical, source-agnostic verb of an event — what happened — shared across every
 * tool (a Docket task completing and a Linear issue completing are both `completed`).
 *
 * @remarks
 * Distinct from `audit_event_type` (Docket's own compliance ledger): `event_kind` is the
 * user-facing activity verb. The forward-looking `calendar_*`/`task_assignment` kinds are
 * reserved now so later providers add no enum migration. Source attribution rides on the
 * separate {@link sourceSystem} axis; "which thing" rides on {@link canonicalEntityKind}.
 *
 * Mirrors `EventKind` in `domain packages` **in order** — values are only ever appended
 * (`ALTER TYPE … ADD VALUE`), because Postgres cannot remove or reorder an enum value and
 * stored rows must keep parsing. The `timer_*`, `elicitation_*` and `agent_*` families exist
 * so the recipient router and notification policy can branch without decoding `detail`.
 *
 * `meeting_attended` means **accepted and elapsed**, not observed presence. Docket cannot know
 * whether somebody was in the room; what it knows is that they accepted an invitation, other
 * people were invited, and the time has passed. The distinction matters because this log is
 * append-only and deduped, so a false statement written here cannot later be corrected — which is
 * why the copy derived from it says "I had a design review" and never "I attended one". It earns a
 * value of its own rather than reusing `calendar_invite`/`calendar_update`, which mean "an invite
 * arrived" and "a meeting moved": the recipient router, the minor-kind classifier and automation
 * matchers all branch on `kind` alone, so collapsing the three would make them indistinguishable.
 */
export const eventKind = pgEnum('event_kind', [
  'message',
  'mention',
  'assignment',
  'status_change',
  'comment',
  'reaction',
  'created',
  'completed',
  'calendar_invite',
  'calendar_update',
  'task_assignment',
  'timer_started',
  'timer_paused',
  'timer_resumed',
  'timer_switched',
  'timer_stopped',
  'email_received',
  'elicitation_requested',
  'elicitation_answered',
  'elicitation_expired',
  'agent_started',
  'agent_progress',
  'agent_blocked',
  'agent_completed',
  'agent_failed',
  'field_change',
  'meeting_attended',
]);

/**
 * The active event sources. Retired values remain in the historical migration chain so old
 * databases can be upgraded; new ingestion and writes are restricted by the application
 * provider catalog.
 */
export const sourceSystem = pgEnum('source_system', [
  'docket',
  'linear',
  'github',
  'slack',
  'discord',
  'google_calendar',
  'gmail',
  'google_drive',
  'outlook',
]);

/**
 * The canonical, source-agnostic type of the thing an event is about — the core of
 * "scale to many tools": a Docket task, a Linear issue, and a GitHub PR all collapse to
 * `work_item` and share one row UI, with the source as a badge.
 *
 * @remarks
 * A deliberate superset of `resourceKind` — it adds the external-only kinds
 * (`thread`, `message`, `document`) that have no Docket containment node, plus
 * `agent_session`, the subject an elicitation or an agent milestone is about when the run
 * has no task attached. Each translator maps its native object types onto this closed
 * taxonomy at the edge.
 */
export const canonicalEntityKind = pgEnum('canonical_entity_kind', [
  'work_item',
  'project',
  'program',
  'initiative',
  'cycle',
  'thread',
  'message',
  'document',
  'calendar_event',
  'person',
  'organization',
  'agent_session',
]);

/** Processing status of one raw inbound event in the durable write-ahead inbox. */
export const inboundEventStatus = pgEnum('inbound_event_status', [
  'received',
  'processing',
  'processed',
  'failed',
  'skipped',
]);

/**
 * How far entity association has got for one event.
 *
 * @remarks
 * `unmatched` and `pending` both leave `entity.docketEntityId` null, and the difference is what
 * bounds the re-association sweep: `pending` is "Docket could mirror this and has not yet",
 * `unmatched` is "no Docket table represents this kind". Order-locked against `EntityAssociation`
 * in `domain packages`.
 */
export const entityAssociation = pgEnum('entity_association', ['pending', 'matched', 'unmatched']);

/** Lifecycle status of one user's daily digest for a given day (`skipped_empty` = no activity). */
export const dailyDigestStatus = pgEnum('daily_digest_status', [
  'pending',
  'generating',
  'generated',
  'sent',
  'failed',
  'skipped_empty',
]);

/** Health of an external event subscription (provider webhook / push channel). */
export const eventSubscriptionStatus = pgEnum('event_subscription_status', [
  'active',
  'expired',
  'revoked',
  'error',
]);

/**
 * Why an observation reached a given user — the relevance reason stored on
 * `observation_recipient` and surfaced as the personal stream's `relevance`.
 *
 * @remarks
 * The cross-org "concerns me" feed fans out only these targeted reasons; the
 * org-wide firehose (`/orgs/:orgId/stream`) is served by the org query with a
 * null relevance, so there is no `workspace` reason here. `awaiting_you` is the
 * strongest: work has halted until this person answers or unblocks it.
 */
export const streamRelevance = pgEnum('stream_relevance', [
  'mention',
  'assignment',
  'owned',
  'followed',
  'participant',
  'awaiting_you',
]);

/** Cadence of a generated cross-org summary (lunch / end-of-day / end-of-week). */
export const summaryCadence = pgEnum('summary_cadence', ['lunch', 'eod', 'eow']);

/**
 * How far one person's narrated day has got.
 *
 * @remarks
 * Deliberately says nothing about *delivery*: a narrated day is a record, and an email or a push is
 * one delivery of it (see `daily_digest`). That separation is why there is no `sent` here, and it is
 * what lets several cadences share one day's episodes instead of each re-deriving them.
 *
 * `empty` is a real outcome rather than a failure — a day with no activity records that fact, so the
 * cost control ("no events, no model call, no email") is a state rather than an absence of state.
 */
export const activityDayStatus = pgEnum('activity_day_status', [
  'pending',
  'reconciling',
  'ready',
  'empty',
  'failed',
]);

/**
 * How far one highlight's narration has got.
 *
 * @remarks
 * Separate from {@link activityDayStatus} because episodes are cheap, reliable facts and narration
 * is an expensive call to a model that can fail on its own. Persisting the episode first and
 * filling the sentence in after means a model outage degrades the *prose* of a day rather than
 * losing its *record*, and a retry is free because the episode key is already stable.
 */
export const activityNarrationState = pgEnum('activity_narration_state', [
  'pending',
  'generating',
  'ready',
  'failed',
]);
