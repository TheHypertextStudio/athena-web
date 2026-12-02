/**
 * `@docket/db` — agent execution generations, dispatch outbox, and replay nonces.
 *
 * @remarks
 * Extracted from `schema/agents.ts`: holds durable execution generation leases,
 * Docket-to-Cloudflare dispatch outbox rows, and signed execution request nonces.
 */
import { sql } from 'drizzle-orm';
import {
  check,
  foreignKey,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { agentSessionRunStatus } from '../../enums';
import { genId } from '../../id';
import { user } from '../auth';
import { organization } from '../identity';
import { agentSession } from './sessions';

/** Directional secret boundary represented by a persisted replay nonce. */
export type ExecutionRequestDirection = 'cloudflare_to_docket' | 'docket_to_cloudflare';

/**
 * The dispatcher admission path that created one run.
 *
 * @remarks
 * Athena is the grand dispatcher for all tracked work, which is only true if every run row can
 * name the admission that produced it. A `NOT NULL` column with a closed CHECK makes a run
 * inserted by some future side path either name itself or fail to insert.
 *
 * `'unclassified'` means "not produced by an Athena dispatch admission". It covers exactly two
 * populations: rows written before this column existed (it is the default, so adding the column
 * to a live table could not reject them), and runs materialized by an external front door —
 * today Linear's Agent platform — where the admission decision was made by the provider rather
 * than by Athena. It is never the answer for work Athena herself dispatched.
 */
export type AgentRunDispatchOrigin =
  'athena_admission' | 'execution_advance' | 'lease_recovery' | 'unclassified';

/** Opaque Cloudflare side effect recoverable from an agent run row. */
export type AgentSessionDispatchAction = 'enqueue' | 'wake';

/** Delivery lifecycle for a Docket-owned execution outbox intent. */
export type AgentSessionDispatchStatus = 'pending' | 'delivering' | 'delivered' | 'failed';

/**
 * One durable execution generation for an Athena session.
 *
 * @remarks
 * Docket owns this idempotency and lease record; Cloudflare receives only the opaque run and
 * workflow ids. A retry must reuse the same session/generation pair rather than duplicate work.
 */
export const agentSessionRun = pgTable(
  'agent_session_run',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    sessionId: text('session_id')
      .notNull()
      .references(() => agentSession.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id').references(() => organization.id, {
      onDelete: 'cascade',
    }),
    ownerUserId: text('owner_user_id').references(() => user.id, { onDelete: 'cascade' }),
    generation: integer('generation').notNull(),
    workflowInstanceId: text('workflow_instance_id').notNull(),
    status: agentSessionRunStatus('status').notNull().default('queued'),
    attempt: integer('attempt').notNull().default(0),
    leaseToken: text('lease_token'),
    leaseExpiresAt: timestamp('lease_expires_at'),
    lastError: text('last_error'),
    /**
     * Which dispatcher admission created this run.
     *
     * @remarks
     * The dispatch reference every run carries. `'unclassified'` is the column default and
     * exists solely so this column could be added to a live table; no code path writes it.
     */
    dispatchOrigin: text('dispatch_origin')
      .$type<AgentRunDispatchOrigin>()
      .notNull()
      .default('unclassified'),
    /**
     * What this generation consumed at the model provider, accumulated across its turns.
     *
     * @remarks
     * Null means unmeasured, not free. Lattice runtimes can report token counts, just as hosted
     * providers do. Preserve reported counts regardless of who owns the hardware; leave these
     * columns null when no turn reports usage so missing measurements never read as zero.
     *
     * Cache reads and cache writes are separate because they are priced differently.
     */
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    cacheReadTokens: integer('cache_read_tokens'),
    cacheCreationTokens: integer('cache_creation_tokens'),
    /** The model that served this generation, as the provider named it. Null when unmeasured. */
    model: text('model'),
    /** Own-hardware provenance, preserved even when token counts are unavailable. */
    usageBackend: text('usage_backend').$type<'lattice'>(),
    queuedAt: timestamp('queued_at').notNull().defaultNow(),
    startedAt: timestamp('started_at'),
    completedAt: timestamp('completed_at'),
  },
  (t) => [
    uniqueIndex('agent_session_run_generation_uq').on(t.sessionId, t.generation),
    check(
      'agent_session_run_dispatch_origin_check',
      sql`${t.dispatchOrigin} in ('athena_admission', 'execution_advance', 'lease_recovery', 'unclassified')`,
    ),
    uniqueIndex('agent_session_run_workflow_uq').on(t.workflowInstanceId),
    index('agent_session_run_org_status_idx').on(t.organizationId, t.status),
    index('agent_session_run_owner_status_idx').on(t.ownerUserId, t.status),
    foreignKey({
      columns: [t.sessionId, t.ownerUserId],
      foreignColumns: [agentSession.id, agentSession.ownerUserId],
      name: 'agent_session_run_parent_owner_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.sessionId, t.organizationId],
      foreignColumns: [agentSession.id, agentSession.organizationId],
      name: 'agent_session_run_parent_org_fk',
    }).onDelete('cascade'),
    check(
      'agent_session_run_attribution_check',
      sql`(${t.ownerUserId} IS NOT NULL AND ${t.organizationId} IS NULL)
        OR (${t.ownerUserId} IS NULL AND ${t.organizationId} IS NOT NULL)`,
    ),
    check(
      'agent_session_run_workflow_check',
      sql`${t.workflowInstanceId} = ${t.sessionId} || ':' || ${t.generation}::text`,
    ),
  ],
);

/**
 * Durable outbox for the two opaque Docket-to-Cloudflare execution messages.
 *
 * @remarks
 * The message is derived from the referenced run; no prompt, owner, credential, or tool payload is
 * duplicated here. A unique action per run makes retries and duplicate sweepers idempotent.
 */
export const agentSessionDispatch = pgTable(
  'agent_session_dispatch',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    runId: text('run_id')
      .notNull()
      .references(() => agentSessionRun.id, { onDelete: 'cascade' }),
    action: text('action').$type<AgentSessionDispatchAction>().notNull(),
    status: text('status').$type<AgentSessionDispatchStatus>().notNull().default('pending'),
    attempt: integer('attempt').notNull().default(0),
    availableAt: timestamp('available_at').notNull().defaultNow(),
    leaseToken: text('lease_token'),
    leaseExpiresAt: timestamp('lease_expires_at'),
    lastError: text('last_error'),
    deliveredAt: timestamp('delivered_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('agent_session_dispatch_run_action_uq').on(t.runId, t.action),
    index('agent_session_dispatch_due_idx').on(t.status, t.availableAt),
    index('agent_session_dispatch_lease_idx').on(t.status, t.leaseExpiresAt),
    check('agent_session_dispatch_action_check', sql`${t.action} in ('enqueue', 'wake')`),
    check(
      'agent_session_dispatch_status_check',
      sql`${t.status} in ('pending', 'delivering', 'delivered', 'failed')`,
    ),
  ],
);

/**
 * Persistent replay fence for signed Docket/Cloudflare execution requests.
 *
 * @remarks
 * A nonce is unique only within its authentication direction because the two directions use
 * independent secrets. Expired rows are safe to delete after their five-minute HMAC window.
 */
export const executionRequestNonce = pgTable(
  'execution_request_nonce',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    direction: text('direction').$type<ExecutionRequestDirection>().notNull(),
    nonce: text('nonce').notNull(),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('execution_request_nonce_direction_nonce_uq').on(t.direction, t.nonce),
    index('execution_request_nonce_expiry_idx').on(t.expiresAt),
    check(
      'execution_request_nonce_direction_check',
      sql`${t.direction} in ('cloudflare_to_docket', 'docket_to_cloudflare')`,
    ),
  ],
);
