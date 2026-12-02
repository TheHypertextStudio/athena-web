/**
 * `@docket/db` — Hub-owned time ledger, interval provenance, context roles,
 * allocation targets, and time-report submission enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/** User-visible lifecycle of a Hub-owned time record. */
export const timeRecordStatus = pgEnum('time_record_status', [
  'open',
  'paused',
  'closed',
  'submitted',
  'superseded',
]);

/** How a time record first entered the ledger. */
export const timeCaptureSource = pgEnum('time_capture_source', [
  'live',
  'manual',
  'reconstructed',
  'agent',
]);

/** The actor responsible for one exact time interval. */
export const timeIntervalActorKind = pgEnum('time_interval_actor_kind', ['human', 'agent']);

/** What occupied an interval; only active modes count as effort by default. */
export const timeIntervalMode = pgEnum('time_interval_mode', [
  'human_active',
  'agent_active',
  'tool_wait',
  'awaiting_human',
]);

/** Provenance for an interval's timestamps. */
export const timeIntervalSource = pgEnum('time_interval_source', [
  'user_timer',
  'manual_entry',
  'reconstructed_entry',
  'agent_runtime',
]);

/** How a non-counting typed context relates to a time record. */
export const timeContextRole = pgEnum('time_context_role', [
  'primary',
  'related',
  'calendar_context',
  'planning_context',
  'agent_context',
]);

/** Which target may receive reportable time credit. */
export const timeAllocationTargetKind = pgEnum('time_allocation_target_kind', [
  'task',
  'workspace',
  'project',
  'category',
]);

/** Lifecycle of an immutable, deliberately-shared time report. */
export const timeSubmissionStatus = pgEnum('time_submission_status', [
  'draft',
  'submitted',
  'withdrawn',
]);
