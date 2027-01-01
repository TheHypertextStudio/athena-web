/** `@docket/api` — the agent runs a person has in progress, as the active-time read reports them. */
import { agentExecution, db } from '@docket/db';
import { and, asc, eq, inArray } from 'drizzle-orm';

/** The caller's own unfinished agent runs, oldest first. */
export async function readActiveAgentExecutions(userId: string) {
  const rows = await db
    .select({
      id: agentExecution.id,
      sessionId: agentExecution.sessionId,
      timeRecordId: agentExecution.timeRecordId,
      status: agentExecution.status,
      startedAt: agentExecution.startedAt,
    })
    .from(agentExecution)
    .where(
      and(
        eq(agentExecution.initiatedByUserId, userId),
        inArray(agentExecution.status, ['queued', 'running', 'tool_wait', 'awaiting_human']),
      ),
    )
    .orderBy(asc(agentExecution.queuedAt));
  return rows.map((row) => ({ ...row, startedAt: row.startedAt?.toISOString() ?? null }));
}
