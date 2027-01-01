/** `@docket/api` — the sources of a task's Activity that are the task's own records. */
import { actor, auditEvent, comment, db, event } from '@docket/db';
import { and, asc, eq, inArray, type SQL } from 'drizzle-orm';
import { alias } from 'drizzle-orm/pg-core';

/** The display name of whoever created the task, if that is still known. */
export async function readCreatorName(
  orgId: string,
  createdBy: string | null,
): Promise<string | null> {
  if (!createdBy) return null;
  const [row] = await db
    .select({ name: actor.displayName })
    .from(actor)
    .where(and(eq(actor.id, createdBy), eq(actor.organizationId, orgId)))
    .limit(1);
  return row?.name ?? null;
}

/** Field changes made to the task itself, oldest first, after the caller's cursor. */
export function readDirectLedger(
  orgId: string,
  taskId: string,
  after: SQL | undefined,
  limit: number,
) {
  return db
    .select({
      id: auditEvent.id,
      actorId: auditEvent.actorId,
      actorName: actor.displayName,
      metadata: auditEvent.metadata,
      origin: auditEvent.origin,
      createdAt: auditEvent.createdAt,
    })
    .from(auditEvent)
    .leftJoin(actor, eq(auditEvent.actorId, actor.id))
    .where(
      and(
        eq(auditEvent.organizationId, orgId),
        eq(auditEvent.subjectType, 'task'),
        eq(auditEvent.subjectId, taskId),
        eq(auditEvent.type, 'updated'),
        after,
      ),
    )
    .orderBy(asc(auditEvent.createdAt), asc(auditEvent.id))
    .limit(limit);
}

/** Comments on the task with their author and last editor, oldest first. */
export function readComments(orgId: string, taskId: string, after: SQL | undefined, limit: number) {
  const editor = alias(actor, 'comment_editor');
  return db
    .select({
      id: comment.id,
      authorId: comment.authorId,
      createdBy: comment.createdBy,
      origin: comment.origin,
      actorName: actor.displayName,
      editedAt: comment.editedAt,
      editedById: comment.editedById,
      editedOrigin: comment.editedOrigin,
      editorName: editor.displayName,
      body: comment.body,
      createdAt: comment.createdAt,
    })
    .from(comment)
    .leftJoin(actor, eq(comment.authorId, actor.id))
    .leftJoin(editor, eq(comment.editedById, editor.id))
    .where(
      and(
        eq(comment.organizationId, orgId),
        eq(comment.subjectType, 'task'),
        eq(comment.subjectId, taskId),
        after,
      ),
    )
    .orderBy(asc(comment.createdAt), asc(comment.id))
    .limit(limit);
}

/** Timer transitions recorded against the task, oldest first. */
export function readTimerEvents(
  orgId: string,
  taskId: string,
  after: SQL | undefined,
  limit: number,
) {
  return db
    .select({ id: event.id, actor: event.actor, title: event.title, occurredAt: event.occurredAt })
    .from(event)
    .where(
      and(
        eq(event.organizationId, orgId),
        eq(event.docketEntityId, taskId),
        inArray(event.kind, [
          'timer_started',
          'timer_paused',
          'timer_resumed',
          'timer_switched',
          'timer_stopped',
        ]),
        after,
      ),
    )
    .orderBy(asc(event.occurredAt), asc(event.id))
    .limit(limit);
}
