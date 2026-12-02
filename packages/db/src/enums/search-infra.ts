/**
 * `@docket/db` — Search indexing outbox, idempotency, canvas command effects,
 * and service health-probe enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/** Idempotency-key record status (frozen addition). */
export const idempotencyStatus = pgEnum('idempotency_status', ['in_progress', 'completed']);

/** Broad information architecture family for one indexed search document. */
export const searchDocumentFamily = pgEnum('search_document_family', [
  'work',
  'people',
  'content',
  'activity',
]);

/** Narrow semantic kind for one indexed search document. */
export const searchDocumentKind = pgEnum('search_document_kind', [
  'organization',
  'team',
  'member',
  'agent',
  'agent_session',
  'task',
  'project',
  'program',
  'initiative',
  'milestone',
  'cycle',
  'label',
  'saved_view',
  'comment',
  'update',
  'attachment',
  'calendar_event',
  'activity',
  // A resource outside Docket that the workspace has referenced. Indexed so the Library and the
  // command palette reach it through the same read model and the same visibility filter as
  // first-party rows, rather than through a second query path beside them.
  'external_resource',
]);

/** Index outbox operation for a source row. */
export const searchIndexJobOperation = pgEnum('search_index_job_operation', ['upsert', 'delete']);

/** Why an index outbox job was created. */
export const searchIndexJobReason = pgEnum('search_index_job_reason', [
  'entity_write',
  'event_log',
  'backfill',
  'repair',
  'manual',
]);

/** Durable lifecycle state for one index outbox job. */
export const searchIndexJobStatus = pgEnum('search_index_job_status', [
  'pending',
  'processing',
  'succeeded',
  'failed',
]);

/** Durable lifecycle state for one canvas command consequence job. */
export const objectCommandEffectStatus = pgEnum('object_command_effect_status', [
  'pending',
  'processing',
  'succeeded',
  'failed',
]);

/**
 * What a health probe concluded about one service.
 *
 * @remarks
 * Five outcomes, because three of them are ways of not being `up` that call for different
 * responses. `degraded` is reachable but wrong. `disabled` is switched off on purpose — the
 * Cloudflare runner ships behind a flag production currently holds off, and paging someone for a
 * deliberate configuration is noise. `unknown` is the honest answer when there is no basis to
 * judge: a dependency whose health is derived from real traffic, with no traffic in the window, has
 * told us nothing, and recording that as `up` would be claiming success where nothing happened.
 *
 * Each is a written row rather than an absent one, so a service that stops being checked is visible
 * instead of silently dropping out of the report.
 */
export const probeOutcome = pgEnum('probe_outcome', [
  'up',
  'degraded',
  'down',
  'disabled',
  'unknown',
]);
