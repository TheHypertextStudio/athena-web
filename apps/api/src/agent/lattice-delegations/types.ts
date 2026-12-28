/**
 * Shared contracts, constants, and internal types for durable Lattice delegations.
 *
 * @module
 */
import type { agentDelegation, athenaAssignment, db, latticeConnection } from '@docket/db';
import type {
  RelayRuntimeRegistrationView,
  RelaySealedEnvelope,
  RelayWorkEventsResponse,
  RelayWorkResultAcknowledged,
} from '@lovelace-ai/compute';
import type {
  BuildAgentTaskOptions,
  RelayWorkState,
  SubmittedWork,
  SubmitWorkOptions,
} from '@lovelace-ai/lattice-relay-client';
import type { WorkKeyPair } from '@lovelace-ai/lattice-relay-crypto';

import type { LatticeConnectionRow } from '../../routes/lattice-connection';

/** Leave time for a local model to finish and for transient relay/poll retries after immediate submission. */
export const DELEGATION_DEADLINE_MS = 30 * 60_000;
/** Maximum delegations polled or reconciled per scheduler pass. */
export const MAX_POLL_BATCH = 10;
/** Maximum prepared delegations submitted per scheduler pass. */
export const MAX_SUBMIT_BATCH = 10;
/** How long work waits for an offline device before it stops. */
export const DEVICE_WAIT_MS = 5 * 60_000;
/** How often waiting work asks again whether its device is back. */
export const DEVICE_RETRY_MS = 60_000;
/** Backoff delay before retrying transient relay or authorization errors. */
export const TRANSIENT_RETRY_MS = 5_000;
/** Lease duration granted to an active submitter claiming a prepared delegation. */
export const SUBMISSION_LEASE_MS = 30_000;
/** Grace window past the work deadline before exhausting remote cancellation retries. */
export const SUBMISSION_DEADLINE_GRACE_MS = 5_000;

/** Relay events response narrowed to the relay client's surface work state enum. */
export type SurfaceWorkEventsResponse = Omit<RelayWorkEventsResponse, 'state'> & {
  readonly state: RelayWorkState;
};

/** Additional authenticated data binding a sealed delegation work envelope to its target. */
export interface LatticeWorkEnvelopeAad {
  readonly latticeId: string;
  readonly workId: string;
}

/** The wire and crypto boundary implemented by the official Lovelace packages. */
export interface LatticeDelegationDependencies {
  readonly generateReplyKey: (keyId: string) => Promise<WorkKeyPair>;
  readonly buildAgentTaskCommand: (input: BuildAgentTaskOptions) => unknown;
  readonly listRuntimes: (
    connection: LatticeConnectionRow,
  ) => Promise<readonly RelayRuntimeRegistrationView[]>;
  readonly submitWork: (
    connection: LatticeConnectionRow,
    input: SubmitWorkOptions,
  ) => Promise<SubmittedWork>;
  readonly pollEvents: (
    connection: LatticeConnectionRow,
    workId: string,
    cursor: string,
  ) => Promise<SurfaceWorkEventsResponse>;
  readonly openWork: (
    envelope: RelaySealedEnvelope,
    privateKey: string,
    aad: LatticeWorkEnvelopeAad,
  ) => Promise<unknown>;
  readonly cancelWork: (
    connection: LatticeConnectionRow,
    workId: string,
  ) => Promise<Pick<SubmittedWork, 'state'>>;
  readonly acknowledgeResult: (
    connection: LatticeConnectionRow,
    workId: string,
  ) => Promise<Pick<SubmittedWork, 'state'> & Pick<RelayWorkResultAcknowledged, 'acknowledgedAt'>>;
}

/** Counts returned by one bounded scheduler pass. */
export interface LatticeDelegationSweepResult {
  readonly polled: number;
  readonly submitted: number;
  readonly proposed: number;
  readonly failed: number;
  readonly canceled: number;
  readonly acknowledged: number;
}

/** Independent emergency controls for relay reads and new submissions. */
export interface LatticeDelegationSweepOptions {
  readonly pollingEnabled: boolean;
  readonly submissionsEnabled: boolean;
}

/** Ephemeral reply keypair persisted sealed on a prepared or submitted delegation. */
export interface StoredReplyKey extends WorkKeyPair {
  readonly keyId: string;
}

/** Drizzle transaction handle scoped to `db.transaction`. */
export type LatticeTransaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Database handle accepting either the root pool or an active transaction. */
export type LatticeDbHandle = typeof db | LatticeTransaction;

/** Selected row from the `agent_delegation` table. */
export type DelegationRow = typeof agentDelegation.$inferSelect;

/** Selected row from the `lattice_connection` table. */
export type ConnectionRow = typeof latticeConnection.$inferSelect;

/** Selected row from the `athena_assignment` table. */
export type AssignmentRow = typeof athenaAssignment.$inferSelect;

/** Terminal payload persisted beside the settlement timestamp. */
export interface TerminalOutcome {
  readonly outcome: string;
  readonly payload?: unknown;
}

/** Verified assignment and connection context for an active delegation. */
export interface AuthorizedDelegationContext {
  readonly assignment: AssignmentRow;
  readonly connection: ConnectionRow;
}

/** Result of checking owner access and Lattice connection validity. */
export type DelegationAuthorization =
  | { readonly authorized: true; readonly context: AuthorizedDelegationContext }
  | {
      readonly authorized: false;
      readonly failureCode: 'access_lost' | 'oauth_invalid';
    };

/** What one remote cancellation attempt proved about the work Lovelace Lattice holds. */
export interface RemoteCancellation {
  /** Lattice said the work is gone, so Docket may settle. */
  readonly confirmed: boolean;
  /** No later attempt can do better, so retrying would strand the delegation. */
  readonly unreachable: boolean;
  readonly workState: string | null;
  readonly failureCode: string | null;
}
