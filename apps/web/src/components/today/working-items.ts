/**
 * `today/working-items` — agents working right now, as the rows Today shows.
 *
 * @remarks
 * `GET /v1/hub/working` carries two kinds of work: sessions Docket runs or records, and Tasks that
 * outside agents such as Claude Code took from the work queue. A person asks one question of both
 * ("what is being done, by whom?"), so both become the same row.
 */
import { relativeTime } from '@docket/ui';
import type { InferResponseType } from 'hono/client';

import type { api } from '@/lib/api';

import type { ContextTarget } from './use-work-context';

const CLOCK = new Intl.DateTimeFormat(undefined, { timeStyle: 'short' });

/** Working now as the API returns it. */
export type WorkingNow = InferResponseType<(typeof api.v1.hub)['working']['$get'], 200>;
type WorkingSession = WorkingNow['items'][number];
type ClaimedWork = NonNullable<WorkingNow['claims']>[number];

/** One piece of work an agent is doing. */
export interface WorkingRow {
  readonly id: string;
  readonly title: string;
  readonly agentName: string;
  /** What the agent is doing, or where the work is. */
  readonly step: string;
  readonly organizationId: string | null;
  /** Where the row opens, or null when the work has no page of its own. */
  readonly href: string | null;
  /** Where context for this work goes, or null when the agent would not read any more. */
  readonly contextTarget: ContextTarget | null;
  /** Whether everyone who can see the Task sees this work; Athena's own sessions are private. */
  readonly shared: boolean;
}

/** A session's state when it has not said what it is doing. */
function plainState(session: WorkingSession, now: Date): string {
  if (session.status === 'awaiting_input') return 'Waiting for an answer';
  if (session.status === 'pending' || session.startedAt === null) return 'Not started yet';
  return `Started ${relativeTime(session.startedAt, now)}`;
}

/** What a session is doing, naming the machine when it runs on one of the caller's own. */
function sessionStep(session: WorkingSession, now: Date): string {
  if (session.lattice) {
    const machine = session.lattice.machineName ?? 'your machine';
    return session.lattice.state === 'prepared'
      ? `Waiting for ${machine}`
      : `Running on ${machine}`;
  }
  return session.currentStep ?? plainState(session, now);
}

/** The Task's page, else the session's own; Athena's private sessions have neither. */
function sessionHref(session: WorkingSession): string | null {
  if (session.task) return `/orgs/${session.task.organizationId}/tasks/${session.task.id}`;
  return session.executorKind === 'registered_agent' && session.organizationId !== null
    ? `/orgs/${session.organizationId}/sessions/${session.sessionId}`
    : null;
}

/** Whether the work is already waiting on the person, who sees it under Needs attention. */
function needsThePerson(session: WorkingSession): boolean {
  return session.questionId !== null || session.lattice?.state === 'proposed';
}

function sessionRow(session: WorkingSession, now: Date): WorkingRow {
  return {
    id: session.sessionId,
    title: session.task?.title ?? session.agent.spawnLabel ?? 'Work without a task',
    agentName: session.agent.name,
    step: sessionStep(session, now),
    organizationId: session.organizationId,
    href: sessionHref(session),
    // A machine gets its instructions once, when it takes the work, so later context is not read.
    contextTarget:
      session.lattice && session.lattice.state !== 'prepared'
        ? null
        : { kind: 'session', id: session.sessionId },
    shared: session.executorKind !== 'athena',
  };
}

function claimRow(claim: ClaimedWork, now: Date): WorkingRow {
  return {
    id: claim.claimId,
    title: claim.task.title,
    agentName: claim.agent.name,
    step: `Started ${relativeTime(claim.claimedAt, now)}`,
    organizationId: claim.organizationId,
    href: `/orgs/${claim.task.organizationId}/tasks/${claim.task.id}`,
    contextTarget: { kind: 'claim', id: claim.claimId },
    shared: true,
  };
}

/**
 * The rows for everything agents are working on.
 *
 * @param working - Working now as the API returned it.
 * @param now - The current instant.
 * @returns sessions, then claimed Tasks, without anything already listed under Needs attention.
 */
export function workingRows(working: WorkingNow, now: Date): WorkingRow[] {
  return [
    ...working.items
      .filter((session) => !needsThePerson(session))
      .map((session) => sessionRow(session, now)),
    ...(working.claims ?? []).map((claim) => claimRow(claim, now)),
  ];
}

/**
 * What the person's own machine is doing about waiting work, or null when there is nothing to say.
 *
 * @param working - Working now as the API returned it.
 * @returns how many Tasks wait for it, and when it is tried again after repeated failures.
 */
export function machineLabel(
  working: Pick<WorkingNow, 'latticeQueued' | 'latticeRestsUntil'>,
): string | null {
  const queued = working.latticeQueued ?? 0;
  const waiting =
    queued === 1
      ? '1 task is waiting for your Lattice machine.'
      : `${String(queued)} tasks are waiting for your Lattice machine.`;
  const resting = working.latticeRestsUntil
    ? `The last three tasks failed on your Lattice machine. Next try at ${CLOCK.format(new Date(working.latticeRestsUntil))}.`
    : null;
  return [queued > 0 ? waiting : null, resting].filter(Boolean).join(' ') || null;
}
