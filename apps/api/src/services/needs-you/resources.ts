/**
 * `@docket/api` — the files and links on the Task behind each Needs you item.
 *
 * @remarks
 * An item has no resources of its own. It shows what is attached to its Task, and what was sent
 * with a comment on that Task, which is where an agent's deliverables land when it submits work.
 * Attaching something to the Task is therefore how it reaches the person deciding, and it is still
 * there after they decide.
 */
import { attachment, comment, db } from '@docket/db';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubNeedsYouResource } from '../../contracts/hub-decisions';

type Resource = z.input<typeof HubNeedsYouResource>;

/**
 * Load the files and links on a set of Tasks, for people already known to see those Tasks.
 *
 * @param taskIds - The Tasks to read.
 * @returns each Task's resources, oldest first; a Task with none is absent.
 */
export async function taskResources(
  taskIds: readonly string[],
): Promise<ReadonlyMap<string, readonly Resource[]>> {
  const byTask = new Map<string, Resource[]>();
  if (taskIds.length === 0) return byTask;
  const rows = await db
    .select({
      id: attachment.id,
      organizationId: attachment.organizationId,
      kind: attachment.kind,
      title: attachment.title,
      taskId: sql<string>`coalesce(${comment.subjectId}, ${attachment.subjectId})`,
    })
    .from(attachment)
    .leftJoin(
      comment,
      and(
        eq(attachment.subjectType, 'comment'),
        eq(comment.id, attachment.subjectId),
        eq(comment.subjectType, 'task'),
        isNull(comment.archivedAt),
      ),
    )
    .where(
      and(
        isNull(attachment.archivedAt),
        or(
          and(eq(attachment.subjectType, 'task'), inArray(attachment.subjectId, [...taskIds])),
          inArray(comment.subjectId, [...taskIds]),
        ),
      ),
    )
    .orderBy(asc(attachment.createdAt), asc(attachment.id));
  for (const { taskId, ...resource } of rows) {
    const group = byTask.get(taskId);
    if (group) group.push(resource);
    else byTask.set(taskId, [resource]);
  }
  return byTask;
}
