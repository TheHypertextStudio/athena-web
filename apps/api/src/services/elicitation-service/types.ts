/**
 * `@docket/api` — shared types, constants, and path helpers for the elicitation service.
 *
 * @remarks
 * Leaf module in the elicitation service DAG: carries row aliases, input/output contracts,
 * presence window configuration, and in-app permalink builders without importing any sibling
 * submodule.
 */
import type { agentElicitation, agentSession } from '@docket/db';
import type { ElicitationFieldError, ElicitationRequest } from '@docket/athena/elicitation';

import type { ElicitationNotifyResult, NotifyElicitationDeps } from '../elicitation-notify';

/** One persisted elicitation row. */
export type ElicitationRow = typeof agentElicitation.$inferSelect;

/** One persisted agent session row. */
export type SessionRow = typeof agentSession.$inferSelect;

/**
 * How long a focus heartbeat counts for.
 *
 * @remarks
 * Long enough that reading a long answer without touching the keyboard does not make you "absent",
 * short enough that a laptop lid closed two minutes ago does not make a question look live. The
 * surface heartbeats on a shorter cadence than this, so a live session refreshes well before it
 * lapses.
 */
export const ATHENA_PRESENCE_WINDOW_MS = 90_000;

/**
 * Build the in-app path a person lands on to answer one question in the context of its task.
 *
 * @param elicitationId - The target elicitation identifier.
 * @returns Relative app URL pointing at the question.
 */
export function elicitationPermalink(elicitationId: string): string {
  return `/athena?elicitation=${encodeURIComponent(elicitationId)}`;
}

/**
 * Build the in-app path of the task a question exists to implement.
 *
 * @param organizationId - Workspace owning the task, or `null` when unscoped.
 * @param taskId - Task identifier.
 * @returns Relative app URL for the task.
 */
export function elicitationTaskHref(organizationId: string | null, taskId: string): string {
  return organizationId ? `/orgs/${organizationId}/tasks/${taskId}` : '/tasks';
}

/** Everything needed to raise one elicitation. */
export interface RaiseElicitationInput {
  /** The session that will block on the answer. */
  readonly sessionId: string;
  /** The typed request, already validated against `ElicitationRequestSchema`. */
  readonly request: ElicitationRequest;
  /** The model's `tool_use` id, when the question came from a tool call. */
  readonly toolUseId?: string | null;
  /** How long to wait before the timeout policy applies. */
  readonly ttlMs?: number;
  /** The clock; injected so tests can fast-forward. */
  readonly now?: Date;
  /** Push-sender injection, so a test can assert on delivery without a push service. */
  readonly notify?: NotifyElicitationDeps;
}

/** What raising one elicitation produced. */
export interface RaiseElicitationResult {
  /** The persisted question. */
  readonly elicitation: ElicitationRow;
  /** The transcript row a person reads. */
  readonly activityId: string;
  /** The task the question was attached to, created if the session had none. */
  readonly taskId: string;
  /** Whether the asked person was watching when it was raised. */
  readonly live: boolean;
  /**
   * What the notification attempt actually did.
   *
   * @remarks
   * Reported rather than swallowed: "we raised a question and told you" and "we raised a question
   * and could not tell you" are different outcomes, and a caller that cannot tell them apart will
   * eventually claim the second was the first.
   */
  readonly notified: ElicitationNotifyResult;
}

/** Where one question's work is tracked: the task, and the workspace that task lives in. */
export interface ElicitationTaskHome {
  /** The task the question exists to implement. */
  readonly taskId: string;
  /** The workspace that task belongs to; never null, because a task cannot exist outside one. */
  readonly organizationId: string;
}

/** The outcome of submitting one answer. */
export type AnswerElicitationResult =
  | { readonly ok: true; readonly elicitation: ElicitationRow; readonly value: unknown }
  | { readonly ok: false; readonly errors: readonly ElicitationFieldError[] };

/** Who is submitting an answer, and therefore who gets the credit. */
export type ElicitationAnswerSource = 'user' | 'athena';

/** Everything needed to submit one answer. */
export interface AnswerElicitationInput {
  /** The question being answered. */
  readonly elicitationId: string;
  /** The person answering; must be the person asked. Omitted when Athena answers herself. */
  readonly userId?: string;
  /** The submitted value, straight off the wire. */
  readonly value: unknown;
  /** Who is answering. */
  readonly source?: ElicitationAnswerSource;
  /** Athena's reasoning, when she is the one answering. */
  readonly reason?: string | null;
  /** The clock; injected so tests can fast-forward. */
  readonly now?: Date;
}

/** What one deadline sweep settled. */
export interface ElicitationSweepResult {
  /** Questions Athena answered herself because a defensible default was declared. */
  readonly autoResolved: number;
  /** Questions parked because no answer was derivable; nothing was mutated for these. */
  readonly parked: number;
}

/** One elicitation joined to the title of the task it implements. */
export interface ElicitationWithTask {
  /** The question row. */
  readonly row: ElicitationRow;
  /** The linked task's title. */
  readonly taskTitle: string;
}
