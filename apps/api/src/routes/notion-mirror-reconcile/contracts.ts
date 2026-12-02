/**
 * `@docket/api` — shared contracts, types, and budgets for Notion mirror reconciliation.
 *
 * Leaf module with zero dependencies on sibling reconciler modules so every pass shares
 * identical context, result, and row-state shapes without circular imports.
 */
import type { NotionColumnBinding } from '@docket/connections/notion/mirror-contract';
import type { NotionMirrorPort } from '@docket/connections/notion/mirror-port';
import type { MirrorReferences, MirrorValue } from '@docket/connections/notion/mirror-values';
import type { SQL } from 'drizzle-orm';

import type { IntegrationRow } from '../integration-provider';
import type { BodyStateColumns, RecordSyncState } from '../notion-mirror-body';
import type { MirrorEntityRecord } from '../notion-mirror-entities';
import type { MirrorLocalRow } from '../notion-mirror-plan';
import type { UpsertLinkedPageStateInput } from '../sync-notion';

/**
 * How many Notion writes one sync pass will spend.
 *
 * @remarks
 * A sweep runs every fifteen minutes. This budget prevents a first projection of a large workspace
 * from holding the integration's lease for an unbounded pass and starving every other purpose
 * behind it. Provider pacing belongs to the official SDK, which honors Notion's `Retry-After`
 * response instead of delaying every successful request.
 *
 * Reaching it is not an error and not a success: the pass reports what it wrote and leaves the
 * rest for the next sweep, which is why `stampFullSync` is only set on a pass that ran to
 * completion.
 */
export const WRITE_BUDGET = 400;

/** How many times one pass may rebuild databases Notion reports as gone. */
export const MAX_REBUILD_PASSES = 1;

/** Wait for Notion's create to become readable before issuing a replacement request. */
export const DATABASE_CREATE_RECOVERY_WINDOW_MS = 30 * 60 * 1_000;

/** What one pass did. */
export interface MirrorPassResult {
  readonly written: number;
  readonly conflicts: number;
  /**
   * True when the pass covered everything it was asked to.
   *
   * @remarks
   * False when the write budget ran out, and false when a reference could not be resolved *yet* —
   * both mean the sweep should come back rather than record a complete sync.
   */
  readonly complete: boolean;
  /** References a later pass can still fill in, because the target row is not written yet. */
  readonly unresolvedPending: number;
  /**
   * References nothing will ever fill in, because the target has no page and never will.
   *
   * @remarks
   * A person with no Notion account, or a related record the target database does not project at
   * all — an agent on a team, an archived project. Reported but deliberately NOT allowed to mark
   * the pass incomplete: one of either would otherwise stop the workspace ever recording a full
   * sync, while the column is doing exactly what it says and holding the subset it can represent.
   */
  readonly unresolvedPermanent: number;
  /**
   * `entityId → page id` for this entity after the pass, when it projected one.
   *
   * @remarks
   * Handed to the entities projected next, so a relation written later in the same pass points at
   * a page created earlier in it rather than waiting a whole sweep. Absent on a pull-back pass,
   * which creates pages for adopted rows but is not the authority on what this entity projects.
   */
  readonly pageByEntityId?: ReadonlyMap<string, string>;
  /**
   * Whether every row of this entity was written, regardless of what its references resolved to.
   *
   * @remarks
   * The signal `settled` is built from. Distinct from {@link complete}, which is additionally
   * false when a reference is still pending — a fact about OTHER entities that says nothing about
   * whether this one's page set is final.
   */
  readonly wroteEveryRow?: boolean;
}

/** Everything a pass needs to reach Notion and the database. */
export interface MirrorContext {
  readonly orgId: string;
  readonly integrationId: string;
  readonly integrationRow: IntegrationRow;
  readonly actorId: string;
  readonly mirror: NotionMirrorPort;
  readonly now: Date;
}

/** What one sweep across every configured Notion mirror did. */
export interface NotionMirrorSweepResult {
  /** Integrations that had a container page and were therefore eligible. */
  readonly eligible: number;
  /** Runs that actually started (the rest were holding, or held, a lease). */
  readonly ran: number;
  /** Runs that ended in failure. */
  readonly failed: number;
  /**
   * Connections that can never run as configured, and so are silently going nowhere.
   *
   * @remarks
   * A mirror with no container page, or with no owning actor whose credentials it can borrow, is
   * skipped every tick forever. Counting it is the difference between a sweep that reports
   * `{eligible: 0, ran: 0, failed: 0}` — indistinguishable from "nothing was due" — and one that
   * says a workspace is stuck. Not-yet-due is deliberately NOT counted here; that is a healthy
   * cadence, not a stall.
   */
  readonly stalled: number;
}

/**
 * A pass that had nothing to do.
 *
 * @remarks
 * `pageByEntityId` is present and empty rather than absent, and `settled` follows from `complete`
 * being true. An unprovisioned design projects nothing and will project nothing later in this
 * pass either, so references to it are final — leaving it unsettled instead would classify them
 * as retryable and withhold `stampFullSync` on this sweep and every one after it.
 */
export const EMPTY_PASS: MirrorPassResult = {
  written: 0,
  conflicts: 0,
  complete: true,
  unresolvedPending: 0,
  unresolvedPermanent: 0,
  pageByEntityId: new Map(),
};

/** A mirror row plus the id needed to update it. */
export type LoadedMirrorRow = MirrorLocalRow & { readonly mirrorRowId: string };

/** Task-scoped linked page state fields forwarded to `upsertLinkedPageState`. */
export type TaskPageStateInput = Omit<
  UpsertLinkedPageStateInput,
  'organizationId' | 'integrationId'
>;

/** Fields persisted when updating a mirror row after a push or pull. */
export interface MirrorRowSaveInput {
  readonly where: SQL | undefined;
  readonly taskId: string;
  readonly externalPageId: string;
  readonly externalUpdatedAt?: Date;
  readonly lastPushedAt?: Date;
  readonly state?: RecordSyncState | undefined;
  readonly body: BodyStateColumns;
}

/** Reads one entity's records, reloading only after something has changed them. */
export interface RecordLookup {
  /** The record for `entityId`, or undefined when there is no id or no matching row. */
  get: (entityId: string | undefined) => Promise<MirrorEntityRecord | undefined>;
  /** Mark the set stale, after a write that changed what a record projects to. */
  invalidate: () => void;
}

/** What a pull-back pass shares with each row it handles. */
export interface PullPass {
  /** The design's columns. */
  readonly bindings: readonly NotionColumnBinding[];
  /** The pass's reference maps. */
  readonly refs: MirrorReferences;
  /** The entity's records, reloaded after a write. */
  readonly records: RecordLookup;
}

export type { MirrorValue };
