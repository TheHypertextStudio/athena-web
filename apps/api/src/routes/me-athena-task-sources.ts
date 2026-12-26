/** The Tasks an Athena conversation can be about, with the containers that grant access to them. */
import { db, project, task } from '@docket/db';
import { and, eq, inArray, isNull, sql } from 'drizzle-orm';

/** One Task's label and the containers whose grants reach it. */
export interface TaskSourceRow {
  readonly id: string;
  readonly workspaceId: string;
  readonly label: string;
  readonly teamId: string;
  readonly projectId: string | null;
  readonly programId: string | null;
}

/**
 * Load the active Tasks among `taskIds` in one query.
 *
 * @remarks
 * A Task names a Program itself or takes it from its Project, never both (the
 * `task_single_program_source` constraint), so `programId` comes from whichever one is set.
 *
 * @param taskIds - The Tasks to load; an empty list reads nothing.
 * @returns one row per Task that exists and is not archived.
 */
export async function loadTaskSourceRows(
  taskIds: readonly string[],
): Promise<readonly TaskSourceRow[]> {
  if (taskIds.length === 0) return [];
  return db
    .select({
      id: task.id,
      workspaceId: task.organizationId,
      label: task.title,
      teamId: task.teamId,
      projectId: task.projectId,
      programId: sql<string | null>`coalesce(${task.programId}, ${project.programId})`,
    })
    .from(task)
    .leftJoin(
      project,
      and(eq(project.id, task.projectId), eq(project.organizationId, task.organizationId)),
    )
    .where(and(inArray(task.id, [...taskIds]), isNull(task.archivedAt)));
}
