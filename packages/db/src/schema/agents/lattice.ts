/**
 * `@docket/db` — Lovelace Lattice connections, OAuth attempts, credentials, and agent delegations.
 *
 * @remarks
 * Extracted from `schema/agents.ts`: holds personal Lattice runtime bindings, authorization
 * ceremony state, sealed credentials, and durable assignment delegations to Lattice runtimes.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  type AnyPgColumn,
} from 'drizzle-orm/pg-core';

import { integrationStatus } from '../../enums';
import { genId } from '../../id';
import { user } from '../auth';
import { organization } from '../identity';
import { task } from '../work';
import { athenaAssignment } from './assignments';
import { agentSession, sessionActivity } from './sessions';

/** Docket-owned lifecycle for one durable Lattice assignment delegation. */
export type AgentDelegationStatus =
  'prepared' | 'submitted' | 'proposed' | 'completed' | 'failed' | 'canceled';

/** One-use lifecycle for a Lovelace authorization attempt. */
export type LatticeAuthorizationAttemptStatus =
  'pending' | 'exchanging' | 'completed' | 'declined' | 'failed';

/** Decrypted terminal result retained after the one-use reply key is cleared. */
export interface AgentDelegationTerminalOutcome {
  readonly outcome: string;
  readonly report?: string;
  readonly payload?: unknown;
}

/**
 * One person's authorization to run Athena's model work on their own Lovelace Lattice devices.
 *
 * @remarks
 * Per Better Auth user, not per organization, and deliberately so: the thing authorized is a
 * person's own hardware and their own Lovelace account. An org-scoped row would imply a coworker
 * could point the team's Athena at a laptop they do not own.
 *
 * `deviceId` is the `lat_…` id of the personal runtime the person picked. It is nullable because
 * the grant and the device choice are two separate decisions — someone can connect Lovelace,
 * discover they have no paired machine yet, pair one, and come back. A null here is the
 * `no_device_selected` state, which the settings surface renders as an instruction rather than as
 * a failure.
 *
 * `status` is Docket's own view of the connection, refreshed whenever the gateway is read.
 * `lastFailureReason` holds a stable `LatticeUnavailableReason` code, never provider text,
 * so the surface can render application-owned copy for it.
 *
 * @see `docs/engineering/specs/lattice-byo-model.md`
 */
export const latticeConnection = pgTable(
  'lattice_connection',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** Docket's view of the grant: `pending` while consent is in flight. */
    status: integrationStatus('status').notNull().default('pending'),
    /** Whether Athena's turns should actually run on this connection right now. */
    enabled: boolean('enabled').notNull().default(false),
    /** Whether a free machine takes ready tasks nobody labeled for it. */
    readyWork: boolean('ready_work').notNull().default(true),
    /** The `lat_…` personal runtime the person chose; null until they pick one. */
    deviceId: text('device_id'),
    /** The device's display name at selection time, so the UI can name it before a gateway read. */
    deviceName: text('device_name'),
    /** Live device status from the last gateway read. */
    deviceStatus: text('device_status'),
    /** The scope string Lovelace actually granted. */
    grantedScope: text('granted_scope'),
    /** The Lovelace account the grant belongs to, when the gateway has reported it. */
    accountId: text('account_id'),
    /** Stable `LatticeUnavailableReason` code from the last failure; never provider prose. */
    lastFailureReason: text('last_failure_reason'),
    /** When that failure happened. */
    lastFailureAt: timestamp('last_failure_at'),
    /** When Docket last successfully read the gateway with this grant. */
    lastVerifiedAt: timestamp('last_verified_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    // One Lovelace grant per person. Two rows would make "which device answers Athena" ambiguous.
    uniqueIndex('lattice_connection_owner_uq').on(t.ownerUserId),
    // A table CONSTRAINT rather than a unique index, deliberately: `lattice_credential`'s compound
    // foreign key references these two columns, and Postgres requires the referenced uniqueness to
    // exist before the FK is added. Drizzle emits constraints inside `CREATE TABLE` but emits
    // unique indexes *after* the `ALTER TABLE … ADD CONSTRAINT` statements, so an index here makes
    // the generated migration fail with `42830` whenever the batch also contains other new tables.
    unique('lattice_connection_id_owner_uq').on(t.id, t.ownerUserId),
    // A connection cannot be switched on without a device to run on: `enabled` is what the turn
    // path reads, and an enabled row with no target would fail every turn at dispatch time
    // instead of being visibly incomplete in Settings.
    check(
      'lattice_connection_enabled_needs_device_check',
      sql`${t.enabled} = false OR ${t.deviceId} IS NOT NULL`,
    ),
  ],
);

/**
 * One short-lived attempt to replace or create a Lattice grant.
 *
 * @remarks
 * This row is deliberately separate from {@link latticeCredential}: opening, dismissing, denying,
 * or failing a new Lovelace ceremony must never overwrite a working refresh token. Only a
 * successfully exchanged attempt is installed into the active credential row.
 */
export const latticeAuthorizationAttempt = pgTable(
  'lattice_authorization_attempt',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    connectionId: text('connection_id').notNull(),
    ownerUserId: text('owner_user_id').notNull(),
    /** SHA-256 of the signed OAuth state returned to the browser. */
    stateHash: text('state_hash').notNull(),
    /** AES-256-GCM envelope containing only the PKCE verifier. */
    verifierCiphertext: text('verifier_ciphertext').notNull(),
    /** Registered redirect URI bound into the authorization request. */
    redirectUri: text('redirect_uri').notNull(),
    /** Exact least-privilege scope string bound into the authorization request. */
    scope: text('scope').notNull(),
    /** Public S256 challenge paired with the sealed verifier. */
    codeChallenge: text('code_challenge').notNull(),
    status: text('status').$type<LatticeAuthorizationAttemptStatus>().notNull().default('pending'),
    /** Stable Docket-owned failure code; never Lovelace prose. */
    failureReason: text('failure_reason'),
    expiresAt: timestamp('expires_at', { withTimezone: true }).notNull(),
    consumedAt: timestamp('consumed_at', { withTimezone: true }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('lattice_authorization_attempt_state_uq').on(t.stateHash),
    index('lattice_authorization_attempt_owner_status_idx').on(t.ownerUserId, t.status),
    index('lattice_authorization_attempt_expiry_idx').on(t.expiresAt),
    foreignKey({
      columns: [t.connectionId, t.ownerUserId],
      foreignColumns: [latticeConnection.id, latticeConnection.ownerUserId],
      name: 'lattice_authorization_attempt_connection_owner_fk',
    }).onDelete('cascade'),
    check(
      'lattice_authorization_attempt_status_check',
      sql`${t.status} in ('pending','exchanging','completed','declined','failed')`,
    ),
    check(
      'lattice_authorization_attempt_outcome_check',
      sql`(${t.status} = 'pending' AND ${t.consumedAt} IS NULL AND ${t.failureReason} IS NULL)
        OR (${t.status} = 'exchanging' AND ${t.consumedAt} IS NOT NULL AND ${t.failureReason} IS NULL)
        OR (${t.status} = 'completed' AND ${t.consumedAt} IS NOT NULL AND ${t.failureReason} IS NULL)
        OR (${t.status} in ('declined','failed') AND ${t.consumedAt} IS NOT NULL AND ${t.failureReason} IS NOT NULL)`,
    ),
  ],
);

/** AES-256-GCM sealed OAuth tokens for one owner-matched Lattice connection. */
export const latticeCredential = pgTable(
  'lattice_credential',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    connectionId: text('connection_id').notNull(),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    /** The `v1:gcm:…` envelope holding the serialized credential record. */
    ciphertext: text('ciphertext').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('lattice_credential_connection_uq').on(t.connectionId),
    // The compound FK is what makes it impossible to seal one person's tokens against another
    // person's connection row, even through a bug in the route layer.
    foreignKey({
      columns: [t.connectionId, t.ownerUserId],
      foreignColumns: [latticeConnection.id, latticeConnection.ownerUserId],
      name: 'lattice_credential_connection_owner_fk',
    }).onDelete('cascade'),
  ],
);

/** Column surface needed to build indexes and constraints for `agentDelegation`. */
interface AgentDelegationConfigColumns {
  assignmentId: AnyPgColumn;
  cancellationRequestedAt: AnyPgColumn;
  connectionId: AnyPgColumn;
  failureCode: AnyPgColumn;
  logicalSubmissionId: AnyPgColumn;
  nextPollAt: AnyPgColumn;
  organizationId: AnyPgColumn;
  ownerUserId: AnyPgColumn;
  relayCursor: AnyPgColumn;
  replyKeyCiphertext: AnyPgColumn;
  returnedActivityId: AnyPgColumn;
  sessionId: AnyPgColumn;
  status: AnyPgColumn;
  submissionLeaseExpiresAt: AnyPgColumn;
  submissionLeaseToken: AnyPgColumn;
  taskId: AnyPgColumn;
  terminalOutcome: AnyPgColumn;
  workId: AnyPgColumn;
}

/** Indexes and boundary foreign keys for `agentDelegation` (kept separate for function length). */
function agentDelegationRelationsAndIndexes(t: AgentDelegationConfigColumns) {
  return [
    uniqueIndex('agent_delegation_open_assignment_uq')
      .on(t.assignmentId)
      .where(sql`${t.status} in ('prepared','submitted','proposed')`),
    uniqueIndex('agent_delegation_logical_submission_uq').on(t.logicalSubmissionId),
    uniqueIndex('agent_delegation_work_uq').on(t.workId),
    index('agent_delegation_due_idx').on(t.status, t.nextPollAt),
    index('agent_delegation_owner_idx').on(t.ownerUserId, t.status),
    index('agent_delegation_organization_idx').on(t.organizationId),
    index('agent_delegation_task_idx').on(t.taskId),
    index('agent_delegation_assignment_owner_org_idx').on(
      t.assignmentId,
      t.ownerUserId,
      t.organizationId,
    ),
    index('agent_delegation_session_owner_org_idx').on(
      t.sessionId,
      t.ownerUserId,
      t.organizationId,
    ),
    index('agent_delegation_connection_owner_idx').on(t.connectionId, t.ownerUserId),
    index('agent_delegation_returned_activity_session_idx').on(t.returnedActivityId, t.sessionId),
    foreignKey({
      columns: [t.assignmentId, t.ownerUserId, t.organizationId],
      foreignColumns: [
        athenaAssignment.id,
        athenaAssignment.ownerUserId,
        athenaAssignment.organizationId,
      ],
      name: 'agent_delegation_assignment_owner_org_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.sessionId, t.ownerUserId, t.organizationId],
      foreignColumns: [
        agentSession.id,
        agentSession.ownerUserId,
        agentSession.contextOrganizationId,
      ],
      name: 'agent_delegation_session_owner_org_fk',
    }).onDelete('cascade'),
    foreignKey({
      columns: [t.connectionId, t.ownerUserId],
      foreignColumns: [latticeConnection.id, latticeConnection.ownerUserId],
      name: 'agent_delegation_connection_owner_fk',
    }).onDelete('restrict'),
    foreignKey({
      columns: [t.returnedActivityId, t.sessionId],
      foreignColumns: [sessionActivity.id, sessionActivity.sessionId],
      name: 'agent_delegation_returned_activity_session_fk',
    }).onDelete('restrict'),
  ];
}

/** Check constraints enforcing delegation state, lease, reply-key, and terminal invariants. */
function agentDelegationChecks(t: AgentDelegationConfigColumns) {
  return [
    check(
      'agent_delegation_status_check',
      sql`${t.status} in ('prepared','submitted','proposed','completed','failed','canceled')`,
    ),
    check('agent_delegation_cursor_check', sql`char_length(${t.relayCursor}) > 0`),
    check(
      'agent_delegation_submission_lease_check',
      sql`(${t.submissionLeaseToken} IS NULL AND ${t.submissionLeaseExpiresAt} IS NULL)
        OR (${t.status} = 'prepared' AND ${t.submissionLeaseToken} IS NOT NULL AND ${t.submissionLeaseExpiresAt} IS NOT NULL)`,
    ),
    check(
      'agent_delegation_cancellation_intent_check',
      sql`${t.cancellationRequestedAt} IS NULL OR ${t.status} in ('prepared','submitted')`,
    ),
    check(
      'agent_delegation_reply_key_lifecycle_check',
      sql`(${t.status} in ('prepared','submitted','proposed') AND ${t.replyKeyCiphertext} IS NOT NULL)
        OR (${t.status} = 'failed' AND ${t.failureCode} = 'result_decryption_failed' AND ${t.replyKeyCiphertext} IS NOT NULL)
        OR (${t.status} in ('completed','failed','canceled') AND ${t.replyKeyCiphertext} IS NULL)`,
    ),
    check(
      'agent_delegation_terminal_shape_check',
      sql`${t.status} in ('prepared','submitted')
        OR (${t.status} in ('proposed','completed') AND ${t.terminalOutcome} IS NOT NULL)
        OR (${t.status} = 'failed' AND ${t.failureCode} IS NOT NULL)
        OR ${t.status} = 'canceled'`,
    ),
    check(
      'agent_delegation_returned_activity_shape_check',
      sql`(${t.status} in ('proposed','completed') AND ${t.returnedActivityId} IS NOT NULL)
        OR (${t.status} in ('prepared','submitted','failed','canceled') AND ${t.returnedActivityId} IS NULL)`,
    ),
  ];
}

/**
 * One durable hand-off of a private Athena assignment to the owner's Lattice runtime.
 *
 * @remarks
 * Docket writes `workId`, `logicalSubmissionId`, and the encrypted reply key while the row is
 * still `prepared`. A network retry therefore reuses the same identities and cannot enqueue a
 * second remote job. Docket retains the reply key through human review so the relay result remains
 * unacknowledged until the decision settles locally. Terminal settlement clears the key in the
 * same transaction that records the outcome.
 *
 * Every foreign key that crosses an owner or workspace boundary includes that boundary. A bug
 * cannot attach one person's assignment, session, or Lattice connection to another person's
 * delegation, and it cannot combine an assignment and session from different workspaces.
 */
export const agentDelegation = pgTable(
  'agent_delegation',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    ownerUserId: text('owner_user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    assignmentId: text('assignment_id').notNull(),
    sessionId: text('session_id').notNull(),
    taskId: text('task_id').references(() => task.id, { onDelete: 'set null' }),
    connectionId: text('connection_id').notNull(),
    runtimeId: text('runtime_id').notNull(),
    logicalSubmissionId: text('logical_submission_id').notNull(),
    workId: text('work_id').notNull(),
    replyKeyCiphertext: text('reply_key_ciphertext'),
    status: text('status').$type<AgentDelegationStatus>().notNull().default('prepared'),
    workState: text('work_state'),
    submissionLeaseToken: text('submission_lease_token'),
    submissionLeaseExpiresAt: timestamp('submission_lease_expires_at'),
    cancellationRequestedAt: timestamp('cancellation_requested_at'),
    latticeAccountId: text('lattice_account_id'),
    relayCursor: text('relay_cursor').notNull().default('cursor_0'),
    nextPollAt: timestamp('next_poll_at'),
    deadlineAt: timestamp('deadline_at'),
    runtimeName: text('runtime_name'),
    runtimeReachability: text('runtime_reachability'),
    runtimeLastSeenAt: timestamp('runtime_last_seen_at'),
    relayQueuePosition: integer('relay_queue_position'),
    failureCode: text('failure_code'),
    terminalOutcome: jsonb('terminal_outcome').$type<AgentDelegationTerminalOutcome>(),
    /** First decrypted result receipt; human review and acknowledgements never move its usage day. */
    resultReceivedAt: timestamp('result_received_at', { withTimezone: true }),
    returnedActivityId: text('returned_activity_id'),
    resultAcknowledgedAt: timestamp('result_acknowledged_at'),
    submittedAt: timestamp('submitted_at'),
    settledAt: timestamp('settled_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [...agentDelegationRelationsAndIndexes(t), ...agentDelegationChecks(t)],
);
