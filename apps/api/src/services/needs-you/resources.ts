/**
 * `@docket/api` — the files and links on the Task behind each Needs you item.
 *
 * @remarks
 * An item has no resources of its own. It shows what is attached to its Task, and what was sent
 * with a comment on that Task, which is where an agent's deliverables land when it submits work.
 * Attaching something to the Task is therefore how it reaches the person deciding, and it is still
 * there after they decide.
 */
import { attachment, comment, db, externalResource, mention } from '@docket/db';
import { and, asc, eq, inArray, isNull, or, sql } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubNeedsYouPage, HubNeedsYouResource } from '../../contracts/hub-decisions';

type Resource = z.input<typeof HubNeedsYouResource>;
type Page = z.input<typeof HubNeedsYouPage>;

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

/**
 * Load the pages linked from a set of Tasks' descriptions and comments, for people already known to
 * see those Tasks. A page also attached to the Task is left out, because it is already among the
 * Task's resources.
 *
 * @param taskIds - The Tasks to read.
 * @returns each Task's pages: its description's in document order, then its comments', oldest
 *   first; a Task with none is absent.
 */
export async function taskPages(
  taskIds: readonly string[],
): Promise<ReadonlyMap<string, readonly Page[]>> {
  const byTask = new Map<string, Page[]>();
  if (taskIds.length === 0) return byTask;
  const ids = [...taskIds];
  const taskOf = sql<string>`coalesce(${comment.subjectId}, ${mention.subjectId})`;
  const [rows, attached] = await Promise.all([
    db
      .select({
        id: externalResource.id,
        organizationId: externalResource.organizationId,
        title: sql<string>`coalesce(${externalResource.title}, ${mention.label})`,
        url: externalResource.canonicalUrl,
        taskId: taskOf,
      })
      .from(mention)
      .innerJoin(
        externalResource,
        and(
          eq(externalResource.id, mention.externalResourceId),
          eq(externalResource.organizationId, mention.organizationId),
          isNull(externalResource.archivedAt),
        ),
      )
      .leftJoin(
        comment,
        and(
          eq(mention.subjectType, 'comment'),
          eq(comment.id, mention.subjectId),
          eq(comment.subjectType, 'task'),
          isNull(comment.archivedAt),
        ),
      )
      .where(
        and(
          eq(mention.targetKind, 'external'),
          or(
            and(eq(mention.subjectType, 'task'), inArray(mention.subjectId, ids)),
            inArray(comment.subjectId, ids),
          ),
        ),
      )
      .orderBy(
        sql`case when ${mention.subjectType} = 'task' then 0 else 1 end`,
        asc(comment.createdAt),
        asc(mention.position),
      ),
    db
      .select({ taskId: attachment.subjectId, resourceId: attachment.externalResourceId })
      .from(attachment)
      .where(
        and(
          eq(attachment.subjectType, 'task'),
          inArray(attachment.subjectId, ids),
          isNull(attachment.archivedAt),
        ),
      ),
  ]);
  const seen = new Set(attached.map(({ taskId, resourceId }) => `${taskId}:${resourceId ?? ''}`));
  for (const { taskId, ...page } of rows) {
    const key = `${taskId}:${page.id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const group = byTask.get(taskId);
    if (group) group.push(page);
    else byTask.set(taskId, [page]);
  }
  return byTask;
}
