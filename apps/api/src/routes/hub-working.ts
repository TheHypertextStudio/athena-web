/**
 * `@docket/api` — agents working right now (`GET /v1/hub/working`).
 *
 * @remarks
 * The live half of the Hub's agent picture, beside the decision queue: every session that is
 * pending, running, or waiting on a question, across the caller's personal Athena and their
 * workspaces. Visibility follows session delivery, not deciding: an Athena session only for its
 * owner, a registered agent's session for any member of its workspace, and a task-bound one only
 * while its Task is visible. Tasks held from the work queue come from `hub-claimed-work.ts`. Web
 * Today, mobile Home and the Working widget read it.
 */
import { agentDelegation, agentSession, db, latticeConnection } from '@docket/db';
import { and, desc, eq, inArray, or } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubAgentWorkOut, HubWorkingOut } from '../contracts/hub-decisions';
import { eligibleLatticeTasks, latticeRestsUntil } from '../agent/lattice-routing';
import { pendingElicitationsFor } from '../services/elicitation-service';
import { claimedWorkFor } from './hub-claimed-work';
import {
  agentCard,
  loadAgentNames,
  loadCallerScope,
  loadVisibleTasks,
  withinTaskVisibility,
  type NamedActor,
  type SessionRow,
  type TaskRef,
} from './hub-decisions';

/** Statuses that count as working. */
const WORKING = ['pending', 'running', 'awaiting_input'] as const;

type WorkingRow = SessionRow & {
  readonly status: (typeof WORKING)[number];
  readonly currentStepAt: Date | null;
  readonly startedAt: Date | null;
  readonly createdAt: Date;
};

/** Working sessions the caller may see, before task visibility. */
async function loadWorkingSessions(
  userId: string,
  orgIds: readonly string[],
): Promise<WorkingRow[]> {
  const registered =
    orgIds.length > 0
      ? and(
          eq(agentSession.executorKind, 'registered_agent'),
          inArray(agentSession.organizationId, [...orgIds]),
        )
      : undefined;
  const rows = await db
    .select({
      id: agentSession.id,
      executorKind: agentSession.executorKind,
      organizationId: agentSession.organizationId,
      contextOrganizationId: agentSession.contextOrganizationId,
      agentId: agentSession.agentId,
      taskId: agentSession.taskId,
      initiatorId: agentSession.initiatorId,
      spawnLabel: agentSession.spawnLabel,
      currentStep: agentSession.currentStep,
      status: agentSession.status,
      currentStepAt: agentSession.currentStepAt,
      startedAt: agentSession.startedAt,
      createdAt: agentSession.createdAt,
    })
    .from(agentSession)
    .where(
      and(
        inArray(agentSession.status, [...WORKING]),
        or(
          and(eq(agentSession.executorKind, 'athena'), eq(agentSession.ownerUserId, userId)),
          registered,
        ),
      ),
    );
  return rows.flatMap((row) => {
    const status = WORKING.find((value) => value === row.status);
    return status ? [{ ...row, status }] : [];
  });
}

/** The instant a session last showed signs of life, for ordering. */
function lastActive(row: WorkingRow): number {
  return (row.currentStepAt ?? row.startedAt ?? row.createdAt).getTime();
}

/** Project one working session into its card. */
function toWork(
  row: WorkingRow,
  tasks: ReadonlyMap<string, TaskRef>,
  agents: ReadonlyMap<string, NamedActor>,
  questions: ReadonlyMap<string, string>,
  lattice: ReadonlyMap<string, LatticeWork>,
): z.input<typeof HubAgentWorkOut> {
  return {
    sessionId: row.id,
    executorKind: row.executorKind,
    organizationId: row.executorKind === 'athena' ? row.contextOrganizationId : row.organizationId,
    status: row.status,
    agent: agentCard(row, agents),
    task: (row.taskId ? tasks.get(row.taskId) : undefined) ?? null,
    currentStep: row.currentStep,
    currentStepAt: row.currentStepAt?.toISOString() ?? null,
    startedAt: row.startedAt?.toISOString() ?? null,
    questionId: questions.get(row.id) ?? null,
    lattice: lattice.get(row.id) ?? null,
  };
}

/** A session's Lattice delegation, for its card. */
interface LatticeWork {
  readonly machineName: string | null;
  readonly state: 'prepared' | 'submitted' | 'proposed';
}

const LATTICE_STATES = ['prepared', 'submitted', 'proposed'] as const;

/** The newest live delegation of each shown session, keyed by session id. */
async function loadLatticeWork(sessionIds: readonly string[]): Promise<Map<string, LatticeWork>> {
  if (sessionIds.length === 0) return new Map();
  const rows = await db
    .select({
      sessionId: agentDelegation.sessionId,
      status: agentDelegation.status,
      machineName: latticeConnection.deviceName,
    })
    .from(agentDelegation)
    .leftJoin(latticeConnection, eq(latticeConnection.id, agentDelegation.connectionId))
    .where(
      and(
        inArray(agentDelegation.sessionId, [...sessionIds]),
        inArray(agentDelegation.status, [...LATTICE_STATES]),
      ),
    )
    .orderBy(desc(agentDelegation.createdAt));
  const bySession = new Map<string, LatticeWork>();
  for (const row of rows) {
    const state = LATTICE_STATES.find((value) => value === row.status);
    if (state && !bySession.has(row.sessionId)) {
      bySession.set(row.sessionId, { machineName: row.machineName ?? null, state });
    }
  }
  return bySession;
}

/** The caller's Lattice machine: labeled tasks waiting for it, and when it takes work again. */
async function latticeMachine(
  userId: string,
): Promise<Pick<z.input<typeof HubWorkingOut>, 'latticeQueued' | 'latticeRestsUntil'>> {
  const [connection] = await db
    .select({ id: latticeConnection.id })
    .from(latticeConnection)
    .where(and(eq(latticeConnection.ownerUserId, userId), eq(latticeConnection.enabled, true)))
    .limit(1);
  if (!connection) return { latticeQueued: 0, latticeRestsUntil: null };
  const [waiting, restsUntil] = await Promise.all([
    eligibleLatticeTasks(userId),
    latticeRestsUntil(connection.id, new Date()),
  ]);
  return {
    latticeQueued: waiting.length,
    latticeRestsUntil: restsUntil?.toISOString() ?? null,
  };
}

/**
 * Build the list of agents working for the caller right now.
 *
 * @param userId - The authenticated user.
 * @param limit - The most sessions, and the most claims, to return; `total` counts every session.
 * @returns working sessions, most recently active first.
 */
export async function buildHubWorking(
  userId: string,
  limit: number,
): Promise<z.input<typeof HubWorkingOut>> {
  const scope = await loadCallerScope(userId);
  const orgIds = [...new Set(scope.callers.map((caller) => caller.organizationId))];
  const [candidates, machine, claims] = await Promise.all([
    loadWorkingSessions(userId, orgIds),
    latticeMachine(userId),
    claimedWorkFor(scope.callers, limit),
  ]);
  if (candidates.length === 0) return { items: [], total: 0, claims, ...machine };

  const tasks = await loadVisibleTasks(candidates, scope.callers);
  const visible = new Set(withinTaskVisibility(candidates, tasks).map((row) => row.id));
  const sessions = candidates
    .filter((row) => visible.has(row.id))
    .sort((a, b) => lastActive(b) - lastActive(a) || a.id.localeCompare(b.id));
  const shown = sessions.slice(0, limit);
  const [agents, pending, lattice] = await Promise.all([
    loadAgentNames([...new Set(shown.flatMap((row) => (row.agentId ? [row.agentId] : [])))]),
    pendingElicitationsFor(userId),
    loadLatticeWork(shown.map((row) => row.id)),
  ]);
  // The oldest open question per session: the one the agent is waiting on first.
  const questions = new Map<string, string>();
  for (const { row } of pending) {
    if (!questions.has(row.sessionId)) questions.set(row.sessionId, row.id);
  }
  return {
    items: shown.map((row) => toWork(row, tasks, agents, questions, lattice)),
    total: sessions.length,
    claims,
    ...machine,
  };
}
