/**
 * `@docket/api` — shared types, session guards, and generation-fence helpers for the agent loop.
 */
import { agentSession, db } from '@docket/db';
import type { AgentTurnRuntime } from '@docket/athena/turn';
import { eq } from 'drizzle-orm';

import { NotFoundError } from '../../error';
import { withDemoRuntimeBudget } from '../../lib/demo-runtime-budget';
import type { SessionRow } from '../../routes/agent-session-helpers';
import { LatticeUnavailableError, resolveOwnerTurnRuntime } from '../../routes/lattice-backend';
import { assertHostedExecutionSurface } from '../execution-surface';
import { failureMessage } from '../lattice-failure-copy';
import {
  withRunGenerationFence,
  type RunGenerationEffect,
  type RunGenerationLease,
} from '../run-generation';
import { insertExecutorActivity as insertActivity } from '../session-activity';
import { generalActivityOrganizationId } from '../session-executor';

/** A deterministic boundary immediately before one generation-owned persistence transaction. */
export type GenerationEffectKind =
  | 'initial-transcript'
  | 'reconciled-transcript'
  | 'thought-activity'
  | 'response-activity'
  | 'assistant-turn'
  | 'action-claim'
  | 'action-dispatch'
  | 'action-result';

/** Injectable dependencies for the loop (tests script the turn runtime). */
export interface LoopDeps {
  /** The provider turn runtime; defaults to the container's `agentTurn` port. */
  readonly turnRuntime?: AgentTurnRuntime;
  /** Test seam for one durable generation's lease lifetime. */
  readonly leaseDurationMs?: number;
  /** Test seam for the healthy-worker lease renewal cadence. */
  readonly heartbeatIntervalMs?: number;
  /** Test seam for Athena's per-generation provider-turn checkpoint quantum. */
  readonly generationTurnQuantum?: number;
  /** Test seam that can rotate a lease immediately before an owned persistence transaction. */
  readonly beforeGenerationEffect?: (kind: GenerationEffectKind) => Promise<void>;
}

/** A `tool_use` block extracted from an assistant message. */
export interface ToolUse {
  readonly id: string;
  readonly name: string;
  readonly input: unknown;
}

/** Admission policy for one durable loop entry point. */
export interface DriveAdmission {
  readonly runnableStatuses: readonly SessionRow['status'][];
  readonly clearEndedAt?: boolean;
  /** Preclaimed queued generation supplied by the authenticated Workflow callback. */
  readonly lease?: RunGenerationLease;
  /** Return after one checkpoint instead of claiming the next generation in-process. */
  readonly stopAfterGeneration?: boolean;
}

/** Active generation lease paired with loop test/runtime dependencies. */
export interface LoopLeaseExecution {
  readonly lease: RunGenerationLease;
  readonly deps: LoopDeps;
}

/** Dependencies subset needed around a fenced persistence boundary. */
export type GenerationEffectDeps = Pick<LoopDeps, 'beforeGenerationEffect'>;

/** Run one persisted effect after the deterministic race seam and behind the transaction fence. */
export async function persistGenerationEffect<T>(
  lease: RunGenerationLease,
  deps: GenerationEffectDeps,
  kind: GenerationEffectKind,
  effect: RunGenerationEffect<T>,
): Promise<T> {
  await deps.beforeGenerationEffect?.(kind);
  return withRunGenerationFence(lease, effect);
}

/** Persist only a Docket-owned Lattice reason when an interactive run fails. */
export function latticeFailureActivity(
  session: SessionRow,
  error: unknown,
): RunGenerationEffect<void> | undefined {
  if (!(error instanceof LatticeUnavailableError)) return undefined;
  return async (tx) => {
    await insertActivity(tx, generalActivityOrganizationId(session), session.id, 'error', {
      text: failureMessage(error.reason),
      code: error.reason,
      source: 'lattice',
    });
  };
}

/** Load one session, enforce registered-agent org ownership, and verify its execution surface. */
export async function loadExecutableSession(orgId: string, sessionId: string): Promise<SessionRow> {
  const [session] = await db
    .select()
    .from(agentSession)
    .where(eq(agentSession.id, sessionId))
    .limit(1);
  if (!session) throw new NotFoundError('Session not found');
  if (session.executorKind === 'registered_agent' && session.organizationId !== orgId) {
    throw new NotFoundError('Session not found');
  }
  assertHostedExecutionSurface(session);
  return session;
}

/** Apply reviewer provider-turn admission to personal and registered-agent execution alike. */
export async function selectSessionRuntime(
  session: SessionRow,
  override?: AgentTurnRuntime,
): Promise<AgentTurnRuntime> {
  const runtime = override ?? (await resolveOwnerTurnRuntime(session.ownerUserId));
  if (session.ownerUserId) return withDemoRuntimeBudget(runtime, { userId: session.ownerUserId });
  if (!session.organizationId) return runtime;
  return withDemoRuntimeBudget(runtime, { organizationId: session.organizationId });
}
