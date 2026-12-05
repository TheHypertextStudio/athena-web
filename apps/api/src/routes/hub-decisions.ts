/**
 * `@docket/api` — the Hub decision queue (`GET /v1/hub/decisions`).
 *
 * @remarks
 * Collects every pending agent proposal group the caller is allowed to decide, across their
 * personal Athena and every workspace they belong to, and attaches the context needed to decide
 * from a phone: the asking agent, the bound Task, the requester, and the agent's last words.
 *
 * Authorization mirrors the decision routes exactly, so the queue never offers a card its
 * Approve button would refuse:
 * - Athena sessions: only the owning user (`PUT /v1/me/athena/...`).
 * - Registered-agent sessions: workspace members holding `assign` (`PUT /v1/orgs/:org/sessions/...`),
 *   and, for a task-bound session, only when the Task passes the canonical view predicate.
 *
 * Reads are batched per kind (sessions, proposals, tasks, actors, rationale) so the cost is
 * constant in the number of sessions.
 */
import { actor, agent, agentSession, db, role, sessionActivity, task } from '@docket/db';
import { type Capability, satisfies } from '@docket/authz';
import type { ProposalGroupOut } from '@docket/athena/agent-contract';
import { and, desc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubDecisionOut, HubDecisionsOut } from '../contracts/hub-decisions';
import { listPendingProposalGroupsForSessions } from '../agent/proposals';
import { buildHubTaskViewFilters, type ActiveCallerActor } from './hub-helpers';

/** Capability the registered-agent decision route requires. */
const DECIDE_CAPABILITY: Capability = 'assign';
/** Longest rationale returned; a card shows a quote, never a transcript. */
const RATIONALE_MAX = 600;
/** Name shown for the caller's own Athena sessions. */
const ATHENA_NAME = 'Athena';

/** The session columns the Hub agent projections read. */
export type SessionRow = Pick<
  typeof agentSession.$inferSelect,
  | 'id'
  | 'executorKind'
  | 'organizationId'
  | 'contextOrganizationId'
  | 'agentId'
  | 'taskId'
  | 'initiatorId'
  | 'spawnLabel'
  | 'currentStep'
>;

/** A visible Task, as a Hub agent card names it. */
export interface TaskRef {
  readonly id: string;
  readonly organizationId: string;
  readonly title: string;
}

/** An actor's id and display name. */
export interface NamedActor {
  readonly actorId: string;
  readonly displayName: string;
}

/** Everything loaded once and shared by every card's projection. */
interface DecisionContext {
  readonly tasks: ReadonlyMap<string, TaskRef>;
  readonly agents: ReadonlyMap<string, NamedActor>;
  readonly initiators: ReadonlyMap<string, NamedActor>;
  readonly rationale: ReadonlyMap<string, string>;
}

/** The caller's memberships, with whether each one may decide registered-agent proposals. */
export interface CallerScope {
  readonly callers: ActiveCallerActor[];
  readonly decidingOrgIds: string[];
}

/** Load the caller's active memberships and the orgs where their role holds `assign`. */
export async function loadCallerScope(userId: string): Promise<CallerScope> {
  const rows = await db
    .select({
      id: actor.id,
      organizationId: actor.organizationId,
      capabilities: role.capabilities,
    })
    .from(actor)
    .leftJoin(role, and(eq(actor.roleId, role.id), eq(role.organizationId, actor.organizationId)))
    .where(
      and(
        eq(actor.userId, userId),
        eq(actor.kind, 'human'),
        eq(actor.status, 'active'),
        isNull(actor.archivedAt),
      ),
    );
  return {
    callers: rows.map(({ id, organizationId }) => ({ id, organizationId })),
    decidingOrgIds: rows
      .filter((row) => (row.capabilities ?? []).some((held) => satisfies(held, DECIDE_CAPABILITY)))
      .map((row) => row.organizationId),
  };
}

/** Sessions paused for approval that the caller may decide, before task visibility. */
async function loadDecidableSessions(userId: string, scope: CallerScope): Promise<SessionRow[]> {
  const registered =
    scope.decidingOrgIds.length > 0
      ? and(
          eq(agentSession.executorKind, 'registered_agent'),
          inArray(agentSession.organizationId, scope.decidingOrgIds),
        )
      : undefined;
  return db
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
    })
    .from(agentSession)
    .where(
      and(
        eq(agentSession.status, 'awaiting_approval'),
        or(
          and(eq(agentSession.executorKind, 'athena'), eq(agentSession.ownerUserId, userId)),
          registered,
        ),
      ),
    );
}

/**
 * Task ids bound to sessions awaiting the caller's decision.
 *
 * @remarks
 * Today's `needsAttention.approvals` reads this so its list and the decision queue apply one
 * rule; Today still runs each Task through its own visibility filter.
 *
 * @param userId - The authenticated user.
 * @returns distinct Task ids, unordered.
 */
export async function decidableSessionTaskIds(userId: string): Promise<string[]> {
  const sessions = await loadDecidableSessions(userId, await loadCallerScope(userId));
  return [...new Set(sessions.flatMap((s) => (s.taskId ? [s.taskId] : [])))];
}

/** Load the bound Tasks the caller can see, keyed by id. */
export async function loadVisibleTasks(
  sessions: readonly SessionRow[],
  callers: readonly ActiveCallerActor[],
): Promise<Map<string, TaskRef>> {
  const taskIds = [...new Set(sessions.flatMap((s) => (s.taskId ? [s.taskId] : [])))];
  const orgIds = [...new Set(callers.map((c) => c.organizationId))];
  if (taskIds.length === 0 || orgIds.length === 0) return new Map();
  const [rows, filters] = await Promise.all([
    db
      .select({
        id: task.id,
        organizationId: task.organizationId,
        title: task.title,
        teamId: task.teamId,
        projectId: task.projectId,
        programId: task.programId,
        visibility: task.visibility,
      })
      .from(task)
      .where(and(inArray(task.id, taskIds), inArray(task.organizationId, orgIds))),
    buildHubTaskViewFilters(callers),
  ]);
  return new Map(
    rows
      .filter((row) => filters.get(row.organizationId)?.(row) ?? false)
      .map((row) => [row.id, { id: row.id, organizationId: row.organizationId, title: row.title }]),
  );
}

/**
 * Drop task-bound registered sessions whose Task the caller cannot see.
 *
 * @remarks
 * Matches session delivery: such a session is existence-hidden from the caller, so its decision
 * must be too. Athena sessions stay, since their owner always sees them; only the Task is hidden.
 */
export function withinTaskVisibility(
  sessions: readonly SessionRow[],
  tasks: ReadonlyMap<string, TaskRef>,
): SessionRow[] {
  return sessions.filter(
    (s) => s.executorKind !== 'registered_agent' || s.taskId === null || tasks.has(s.taskId),
  );
}

/** Display names for actors, keyed by actor id. */
async function loadActorNames(actorIds: readonly string[]): Promise<Map<string, NamedActor>> {
  if (actorIds.length === 0) return new Map();
  const rows = await db
    .select({ actorId: actor.id, displayName: actor.displayName })
    .from(actor)
    .where(inArray(actor.id, [...actorIds]));
  return new Map(rows.map((row) => [row.actorId, row]));
}

/** Registered agents' actor identities, keyed by agent id. */
export async function loadAgentNames(
  agentIds: readonly string[],
): Promise<Map<string, NamedActor>> {
  if (agentIds.length === 0) return new Map();
  const rows = await db
    .select({ agentId: agent.id, actorId: actor.id, displayName: actor.displayName })
    .from(agent)
    .innerJoin(actor, eq(agent.actorId, actor.id))
    .where(inArray(agent.id, [...agentIds]));
  return new Map(
    rows.map((row) => [row.agentId, { actorId: row.actorId, displayName: row.displayName }]),
  );
}

/**
 * Each session's latest agent-authored text, keyed by session id.
 *
 * @remarks
 * A paused session's last thought or response is the agent's own account of why it is asking.
 * Human replies are stored as `response` rows with `author: 'user'` and are excluded.
 */
async function loadRationale(sessionIds: readonly string[]): Promise<Map<string, string>> {
  if (sessionIds.length === 0) return new Map();
  const text = sql<string | null>`${sessionActivity.body}->>'text'`;
  const rows = await db
    .selectDistinctOn([sessionActivity.sessionId], { sessionId: sessionActivity.sessionId, text })
    .from(sessionActivity)
    .where(
      and(
        inArray(sessionActivity.sessionId, [...sessionIds]),
        inArray(sessionActivity.type, ['thought', 'response']),
        sql`${sessionActivity.body}->>'author' IS DISTINCT FROM 'user'`,
        sql`nullif(btrim(${text}), '') IS NOT NULL`,
      ),
    )
    .orderBy(sessionActivity.sessionId, desc(sessionActivity.createdAt), desc(sessionActivity.id));
  return new Map(
    rows.flatMap((row) => (row.text ? [[row.sessionId, boundRationale(row.text)] as const] : [])),
  );
}

/** Trim a rationale to {@link RATIONALE_MAX} characters on a word boundary. */
export function boundRationale(text: string): string {
  const trimmed = text.trim();
  if (trimmed.length <= RATIONALE_MAX) return trimmed;
  const cut = trimmed.slice(0, RATIONALE_MAX - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > RATIONALE_MAX / 2 ? cut.slice(0, space) : cut).trimEnd()}…`;
}

/** Load the shared context every card in the queue draws on. */
async function loadDecisionContext(
  sessions: readonly SessionRow[],
  tasks: ReadonlyMap<string, TaskRef>,
): Promise<DecisionContext> {
  const agentIds = [...new Set(sessions.flatMap((s) => (s.agentId ? [s.agentId] : [])))];
  const initiatorIds = [
    ...new Set(
      sessions.flatMap((s) =>
        s.executorKind === 'registered_agent' && s.initiatorId ? [s.initiatorId] : [],
      ),
    ),
  ];
  const [agents, initiators, rationale] = await Promise.all([
    loadAgentNames(agentIds),
    loadActorNames(initiatorIds),
    loadRationale(sessions.map((s) => s.id)),
  ]);
  return { tasks, agents, initiators, rationale };
}

/**
 * The agent a Hub card names: a registered agent's actor, or the caller's own Athena.
 *
 * @param session - The session the card is about.
 * @param agents - Registered agents' actor identities, keyed by agent id.
 */
export function agentCard(
  session: Pick<SessionRow, 'agentId' | 'spawnLabel'>,
  agents: ReadonlyMap<string, NamedActor>,
): z.input<typeof HubDecisionOut>['agent'] {
  const registered = session.agentId ? agents.get(session.agentId) : undefined;
  return {
    actorId: registered?.actorId ?? null,
    name: registered?.displayName ?? ATHENA_NAME,
    spawnLabel: session.spawnLabel,
  };
}

/** Project one pending group and its session into a queue card. */
function toDecision(
  group: z.input<typeof ProposalGroupOut>,
  session: SessionRow,
  context: DecisionContext,
): z.input<typeof HubDecisionOut> {
  const requestedAt = group.items.map((item) => item.createdAt).sort()[0] ?? '';
  const requester = session.initiatorId ? context.initiators.get(session.initiatorId) : undefined;
  return {
    proposalGroupId: group.proposalGroupId,
    sessionId: session.id,
    executorKind: session.executorKind,
    organizationId:
      session.executorKind === 'athena' ? session.contextOrganizationId : session.organizationId,
    agent: agentCard(session, context.agents),
    task: (session.taskId ? context.tasks.get(session.taskId) : undefined) ?? null,
    requestedBy: requester ?? null,
    rationale: context.rationale.get(session.id) ?? null,
    currentStep: session.currentStep,
    requestedAt,
    items: group.items,
  };
}

/**
 * Build the caller's cross-workspace decision queue.
 *
 * @param userId - The authenticated user.
 * @param limit - The most cards to return; `total` still counts all of them.
 * @returns pending decisions, longest-waiting first.
 */
export async function buildHubDecisions(
  userId: string,
  limit: number,
): Promise<z.input<typeof HubDecisionsOut>> {
  const scope = await loadCallerScope(userId);
  const candidates = await loadDecidableSessions(userId, scope);
  if (candidates.length === 0) return { items: [], total: 0 };

  const tasks = await loadVisibleTasks(candidates, scope.callers);
  const sessions = withinTaskVisibility(candidates, tasks);
  const [groups, context] = await Promise.all([
    listPendingProposalGroupsForSessions(sessions.map((s) => s.id)),
    loadDecisionContext(sessions, tasks),
  ]);
  const byId = new Map(sessions.map((s) => [s.id, s]));
  const cards = groups
    .flatMap((group) => {
      const session = byId.get(group.sessionId);
      return session && group.items.length > 0 ? [toDecision(group, session, context)] : [];
    })
    .sort(
      (a, b) =>
        a.requestedAt.localeCompare(b.requestedAt) ||
        a.proposalGroupId.localeCompare(b.proposalGroupId),
    );
  return { items: cards.slice(0, limit), total: cards.length };
}
