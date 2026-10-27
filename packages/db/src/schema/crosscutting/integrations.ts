/**
 * `@docket/db` — crosscutting integration, sync-run, external-actor, and automation tables.
 *
 * @remarks
 * Extracted from `schema/crosscutting.ts`: holds external integration connections, sealed
 * credentials, sync runs, external actor identity mappings, email-to-task suggestions, and
 * user-owned automation rules.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import {
  emailSuggestionStatus,
  externalActorMatch,
  integrationPattern,
  integrationRole,
  integrationStatus,
  syncMode,
  syncRunPurpose,
  syncRunStatus,
  syncTrigger,
  taskPriority,
} from '../../enums';
import { genId } from '../../id';
import type { IntegrationConnection } from '../../types';
import { actor, auditColumns, organization } from '../identity';

/**
 * An org-scoped external integration (Migration or Connector) and its sync mode.
 *
 * @remarks
 * `status` tracks **connection health** and is the spine of the "never report success when
 * nothing happened" invariant: it starts `pending` and is only promoted to `connected` by a
 * real `connector.connect()` (see {@link integrationStatus}). The `lastSync*` columns track
 * the **last sync run** separately so a one-off sync failure on a healthy connection, or a
 * still-valid connection that has never synced, are each represented truthfully. `syncStartedAt`
 * is the in-progress lease used to serialize concurrent (manual + scheduled) runs;
 * `syncCadenceMinutes` drives the background scheduler (null = manual-only).
 */
export const integration = pgTable(
  'integration',
  {
    ...auditColumns(),
    provider: text('provider').notNull(),
    pattern: integrationPattern('pattern').notNull(),
    roles: integrationRole('roles')
      .array()
      .notNull()
      .default(sql`'{}'`),
    connection: jsonb('connection').$type<IntegrationConnection>().notNull().default({}),
    status: integrationStatus('status').notNull().default('pending'),
    config: jsonb('config').$type<Record<string, unknown>>().notNull().default({}),
    syncMode: syncMode('sync_mode').notNull().default('mirror'),
    /**
     * Whether this connector also writes Docket changes back to the provider (two-way sync).
     *
     * @remarks
     * An orthogonal capability layered on top of the read-only `mirror`: a write-back
     * connector still pulls (`mirror`) but additionally pushes local edits/completions/
     * deletions of its `linked` tasks back to the source. Only the Google Tasks (`gtasks`)
     * connector sets this today. Modeled as a flag (not a third `syncMode`) so the migration
     * needs no enum change — see the two-way sync plan for the rationale.
     */
    writeBack: boolean('write_back').notNull().default(false),
    /**
     * The provider account this integration binds to (e.g. a Google `sub`), or null for
     * single-account/legacy integrations.
     *
     * @remarks
     * Lets one org link multiple accounts of the same provider (e.g. several Google Tasks
     * accounts): each linked account gets its own integration row, disambiguated here. The
     * sync engine threads this into the OAuth token fetch (`getAccessToken({ accountId })`) so
     * the right account's grant is used. Null preserves the original one-account behavior.
     */
    externalAccountId: text('external_account_id'),
    /** Status of the most recent sync run (null = never synced). */
    lastSyncStatus: syncRunStatus('last_sync_status'),
    /** Timestamp of the last SUCCESSFUL sync (null = never succeeded). */
    lastSyncedAt: timestamp('last_synced_at'),
    /**
     * Timestamp of the last SUCCESSFUL **full** sync (null = never fully synced).
     *
     * @remarks
     * Distinct from {@link integration.lastSyncedAt}, which advances on every successful
     * sync (full or incremental). The graph reconciler consults this to decide whether the
     * next pull can be incremental (cursor/delta) or must re-walk the whole remote graph.
     */
    lastFullSyncedAt: timestamp('last_full_synced_at'),
    /** Human-readable reason the connection/last-sync is unhealthy (null = healthy). */
    lastError: text('last_error'),
    /**
     * What kind of failure {@link integration.lastError} was — a {@link ProviderErrorKind}.
     *
     * @remarks
     * The connector already classifies every failure structurally (auth, rate limit, network,
     * provider status) and the sync spine threw that away, persisting only the provider's prose.
     * Since provider diagnostics are never rendered — `lastError` is on the web error-source
     * policy's forbidden list — the reader was left with a fixed sentence and no way to learn
     * anything about their own broken connection.
     *
     * Deliberately `text` rather than a Postgres enum: drizzle batches pending migrations into one
     * transaction, so adding an enum value and using it in the same migration trips 55P04. The
     * closed set is enforced by Zod at the API boundary instead.
     */
    lastErrorKind: text('last_error_kind'),
    /** When {@link integration.lastError} was recorded. */
    lastErrorAt: timestamp('last_error_at'),
    /** In-progress lease: set when a sync run starts, cleared when it finishes. */
    syncStartedAt: timestamp('sync_started_at'),
    /** Background re-sync cadence in minutes (null = manual-only, no auto-sync). */
    syncCadenceMinutes: integer('sync_cadence_minutes').default(60),
    /**
     * Per-purpose incremental-sync cursors (see `IntegrationSyncState` in `domain packages`):
     * `{ mail: { cursor, updatedAt } }` today. Opaque, provider-owned values (Gmail
     * `historyId`; Microsoft Graph `deltaLink`), written only while the sync lease is held.
     * `{}` = no cursor yet — the next pull is a full one.
     */
    syncState: jsonb('sync_state').$type<Record<string, unknown>>().notNull().default({}),
  },
  (t) => [
    index('integration_org_idx').on(t.organizationId),
    // Composite target for tenant-scoped foreign keys from the Notion workspace tables, so a
    // child row can never point at another organization's integration.
    uniqueIndex('integration_id_org_uq').on(t.id, t.organizationId),
    // One integration per (org, provider, account): lets an org link several accounts of the
    // same provider (multi-account Google Tasks). Partial so legacy single-account rows
    // (external_account_id IS NULL) are exempt and the old per-(org,provider) reconnect still works.
    uniqueIndex('integration_org_provider_account_uq')
      .on(t.organizationId, t.provider, t.externalAccountId)
      .where(sql`${t.externalAccountId} is not null`),
  ],
);

/**
 * The org-held sealed credential behind one integration (1:1).
 *
 * @remarks
 * Stores only AES-256-GCM ciphertext (sealed with `CREDENTIALS_ENCRYPTION_KEY`, an
 * explicit env requirement — never a hidden default). This is what enforces the MCP
 * security MUST of no token passthrough: agents reach remote services with the org's
 * own stored credential, never a caller's token, and `integration.connection.
 * credentialsRef` points here instead of ever holding a secret. Cascades with its
 * integration.
 */
export const integrationCredential = pgTable(
  'integration_credential',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    /** The sealed secret (`v1:gcm:<iv>:<tag>:<data>` envelope), never plaintext. */
    ciphertext: text('ciphertext').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [uniqueIndex('integration_credential_integration_uq').on(t.integrationId)],
);

/**
 * The durable, auditable record of one connector sync run (one `Connector.importWork` pass).
 *
 * @remarks
 * Replaces the former process-scoped in-memory `SYNC_JOBS` map, which was wiped on every
 * Cloud Run scale-to-zero / deploy — so a failed sync left no trace and the integration kept
 * showing "connected". Persisting each run is what lets the UI show real history and lets the
 * background scheduler reason about what already ran. Scoped by `organizationId` for tenant
 * isolation.
 */
export const syncRun = pgTable(
  'sync_run',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    status: syncRunStatus('status').notNull(),
    trigger: syncTrigger('trigger').notNull(),
    /** What this run pulled: the task mirror or the email-to-task ingest. */
    purpose: syncRunPurpose('purpose').notNull().default('task_sync'),
    /** Items materialized into Docket this run. */
    processed: integer('processed').notNull().default(0),
    /** Items returned by the connector this run. */
    total: integer('total').notNull().default(0),
    /** Failure reason when `status = 'failed'` (null otherwise). */
    error: text('error'),
    /** What kind of failure {@link syncRun.error} was. See {@link integration.lastErrorKind}. */
    errorKind: text('error_kind'),
    startedAt: timestamp('started_at').notNull().defaultNow(),
    finishedAt: timestamp('finished_at'),
  },
  (t) => [index('sync_run_integration_idx').on(t.integrationId, t.startedAt)],
);

/**
 * The identity mapping from a provider-side user (e.g. a Linear member) to a Docket
 * {@link actor}, one row per `(integration, externalId)`.
 *
 * @remarks
 * Written entirely by the sync engine, never by a human — hence the manual id/timestamp
 * columns (matching {@link syncRun} and `dailyPlanItem`) rather than {@link auditColumns},
 * whose `createdBy` presumes a human author. `actorId` is nullable and NULL is an explicit,
 * queryable "unmatched" state (never a fallback): the reconciler resolves it by `email`
 * against an existing Actor, or a human resolves it via `manual` — see `matchedBy`.
 *
 * Three states, and the third is why `ignoredAt` exists:
 *
 * | `actorId` | `ignoredAt` | meaning                                                     |
 * | --------- | ----------- | ----------------------------------------------------------- |
 * | set       | null        | matched, by `email` or `manual` (see `matchedBy`)            |
 * | null      | null        | **undecided** — nobody has said what this person maps to     |
 * | null      | set         | **deliberately excluded** — a human said "don't sync them"   |
 *
 * Without the third state a decision to exclude somebody is byte-identical to never having
 * decided, so the surface asking for it can never be finished and the answer is silently
 * re-litigated by the next email pass. An ignored row is therefore immune to re-matching in
 * exactly the way a `manual` one is — see `syncExternalActors`.
 */
export const externalActor = pgTable(
  'external_actor',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    externalId: text('external_id').notNull(),
    email: text('email'),
    displayName: text('display_name').notNull(),
    avatarUrl: text('avatar_url'),
    actorId: text('actor_id').references(() => actor.id, { onDelete: 'set null' }),
    matchedBy: externalActorMatch('matched_by'),
    /** When a human said not to sync this person; null when nobody has decided. */
    ignoredAt: timestamp('ignored_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    index('external_actor_org_idx').on(t.organizationId),
    uniqueIndex('external_actor_uq').on(t.integrationId, t.externalId),
  ],
);

/**
 * An Athena-synthesized task suggestion drawn from an email thread — a *proposal*, not a task.
 *
 * @remarks
 * Produced by the ingest→funnel→synthesize pipeline; lives in a triage lane until the user
 * accepts (→ materializes a `task`, stamping {@link emailSuggestion.createdTaskId}) or dismisses.
 * Deduped one-per-thread by the unique `(organizationId, externalThreadId)` index so a
 * re-sweep never double-proposes. `createdTaskId` is plain text (no FK) to avoid a circular
 * schema-island import with `work.ts`. See `docs/engineering/specs/email-to-task.md` §2/§6.
 */
export const emailSuggestion = pgTable(
  'email_suggestion',
  {
    ...auditColumns(),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    externalThreadId: text('external_thread_id').notNull(),
    title: text('title').notNull(),
    description: text('description'),
    dueDate: timestamp('due_date'),
    priority: taskPriority('priority').notNull().default('none'),
    suggestedProjectId: text('suggested_project_id'),
    suggestedProgramId: text('suggested_program_id'),
    confidence: integer('confidence'),
    /**
     * RFC 5322 Message-ID of the thread's latest message at ingest time — the
     * cross-provider identity (the same email seen via Gmail and Outlook carries the same
     * Message-ID even though the provider thread ids differ). Soft dedup key: checked
     * before synthesis; deliberately NOT unique (absent for providers that omit it).
     */
    rfc822MessageId: text('rfc822_message_id'),
    status: emailSuggestionStatus('status').notNull().default('pending'),
    emailMeta: jsonb('email_meta'),
    createdTaskId: text('created_task_id'),
  },
  (t) => [
    index('email_suggestion_org_status_idx').on(t.organizationId, t.status),
    uniqueIndex('email_suggestion_thread_uq').on(t.organizationId, t.externalThreadId),
    index('email_suggestion_org_message_id_idx').on(t.organizationId, t.rfc822MessageId),
  ],
);

/**
 * A user-owned automation rule — data, not code: `(on → when → then)`.
 *
 * @remarks
 * `eventMatch` (`on`) matches an observation by kind/subjectType; `condition` (`when`) is the
 * declarative predicate Composite; `actions` (`then`) is the ordered list of action commands.
 * Defaults ship as `isSeed` rows. The engine observes the observation stream and dispatches
 * actions via the handler registry — see `docs/engineering/specs/email-to-task.md` §7.
 */
export const automationRule = pgTable(
  'automation_rule',
  {
    ...auditColumns(),
    name: text('name').notNull(),
    enabled: boolean('enabled').notNull().default(true),
    eventMatch: jsonb('event_match').notNull(),
    condition: jsonb('condition').notNull(),
    actions: jsonb('actions').notNull(),
    isSeed: boolean('is_seed').notNull().default(false),
  },
  (t) => [index('automation_rule_org_idx').on(t.organizationId)],
);
