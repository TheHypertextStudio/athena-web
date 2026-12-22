/**
 * `@docket/api` — complete the tasks a GitHub change finished when it reached the default branch.
 *
 * @remarks
 * The change acts as the person who connected GitHub to the workspace, and only in that
 * workspace: anyone who can land code in a connected repository can name a task, so a change
 * never reaches further than that person's own access there. `githubFinishedWork` decides what
 * counts as finishing a task.
 */
import { db, integration, task } from '@docket/db';
import { canActor } from '@docket/authz';
import { githubFinishedWork, type FinishedWork } from '@docket/integrations';
import { and, eq, isNull } from 'drizzle-orm';

import { createTaskAttachment } from '../content/task-attachment-create';
import { integrationProvenance, runWithProvenance } from '../lib/provenance/context';
import { buildTaskViewFilter } from '../routes/task-helpers';
import { completeTask } from './complete-task';

/** The connected GitHub installation a delivery came through. */
interface GitHubConnection {
  readonly id: string;
  readonly organizationId: string;
  /** The person who connected it. */
  readonly actorId: string;
}

async function githubConnection(integrationId: string): Promise<GitHubConnection | null> {
  const [row] = await db
    .select({
      id: integration.id,
      organizationId: integration.organizationId,
      actorId: integration.createdBy,
    })
    .from(integration)
    .where(and(eq(integration.id, integrationId), eq(integration.status, 'connected')))
    .limit(1);
  return row?.actorId ? { ...row, actorId: row.actorId } : null;
}

/** Complete one named task and link the change to it. A closed task is left alone. */
async function finishTask(connection: GitHubConnection, work: FinishedWork): Promise<boolean> {
  const { organizationId, actorId } = connection;
  const [row] = await db
    .select()
    .from(task)
    .where(
      and(
        eq(task.id, work.taskId),
        eq(task.organizationId, organizationId),
        isNull(task.archivedAt),
        isNull(task.completedAt),
        isNull(task.canceledAt),
      ),
    )
    .limit(1);
  if (!row) return false;
  const canView = await buildTaskViewFilter(organizationId, actorId);
  if (!canView(row)) return false;
  const resource = { kind: 'task', id: row.id, orgId: organizationId } as const;
  if (!(await canActor(actorId, 'contribute', resource, db)).allow) return false;
  await completeTask(row, actorId);
  await createTaskAttachment(
    { orgId: organizationId, actorId, task: row },
    { kind: 'url', title: work.change.title, url: work.change.url },
  );
  return true;
}

/**
 * Complete every task a GitHub delivery finished.
 *
 * @param integrationId - The connection that received the delivery.
 * @param payload - The verified webhook body.
 * @returns how many tasks it completed. A repeated delivery completes none.
 */
export async function completeLandedWork(integrationId: string, payload: unknown): Promise<number> {
  const finished = githubFinishedWork(payload);
  if (finished.length === 0) return 0;
  const connection = await githubConnection(integrationId);
  if (!connection) return 0;
  const base = integrationProvenance('sync', { id: connection.id, provider: 'github' });
  return runWithProvenance(base, async () => {
    let completed = 0;
    for (const work of finished) if (await finishTask(connection, work)) completed += 1;
    return completed;
  });
}
