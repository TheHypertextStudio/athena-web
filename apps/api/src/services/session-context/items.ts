/** `@docket/api` — add, read, save and remove the context of a piece of agent work. */
import { randomUUID } from 'node:crypto';

import { actor, db, genId, sessionContextItem, user } from '@docket/db';
import {
  SESSION_CONTEXT_ITEM_LIMIT,
  type SessionContextContent,
  type SessionContextItemOut,
  type SessionContextOut,
  type SessionContextTarget,
} from '@docket/athena/session-context-contract';
import { asc, count, eq } from 'drizzle-orm';

import { getContainer } from '../../container';
import { createTaskAttachment } from '../../content/task-attachment-create';
import { uploadBuffered } from '../../content/upload-buffered';
import { CapabilityError, ConflictError, NotFoundError } from '../../error';
import { loadTask } from '../../routes/task-helpers';
import { contextAccess, type ContextAccess, type ContextCaller } from './access';
import { deleteContextItems } from './cleanup';

/** One stored item of context. */
export type SessionContextRow = typeof sessionContextItem.$inferSelect;

/** An uploaded file ready to store. */
export interface ContextFile {
  readonly name: string;
  readonly mimeType: string;
  readonly bytes: Uint8Array;
}

/** What an item of context holds, before it is stored. */
type ContextValues = Pick<typeof sessionContextItem.$inferInsert, 'id' | 'kind' | 'title'> &
  Partial<typeof sessionContextItem.$inferInsert>;

/** The column that ties an item to its work. */
function ownerColumn(target: SessionContextTarget) {
  return target.kind === 'session' ? sessionContextItem.sessionId : sessionContextItem.claimId;
}

/** The first line of pasted text, as its title. */
function titleFromText(text: string): string {
  const line = text.split('\n', 1)[0]?.trim() ?? '';
  return line.length > 80 ? `${line.slice(0, 79).trimEnd()}…` : line;
}

function toItemOut(row: SessionContextRow, addedBy: string | null): SessionContextItemOut {
  return {
    id: row.id,
    kind: row.kind,
    title: row.title,
    text: row.body,
    url: row.url,
    file:
      row.kind === 'file'
        ? {
            name: row.fileName ?? row.title,
            mimeType: row.mimeType ?? 'application/octet-stream',
            byteSize: row.byteSize ?? 0,
          }
        : null,
    addedBy,
    createdAt: row.createdAt.toISOString(),
    attachmentId: row.attachmentId,
  };
}

/** Every item on one piece of work, oldest first, without asking who is reading. */
export async function loadContextRows(target: SessionContextTarget): Promise<SessionContextRow[]> {
  return db
    .select()
    .from(sessionContextItem)
    .where(eq(ownerColumn(target), target.id))
    .orderBy(asc(sessionContextItem.createdAt), asc(sessionContextItem.id));
}

/**
 * The context of one piece of work, for a caller who can see it.
 *
 * @remarks
 * Work that has ended reads as empty straight away, before the sweep deletes its items.
 */
export async function readSessionContext(
  caller: ContextCaller,
  target: SessionContextTarget,
): Promise<SessionContextOut> {
  const access = await contextAccess(caller, target);
  const rows = access.live
    ? await db
        .select({ item: sessionContextItem, userName: user.name, actorName: actor.displayName })
        .from(sessionContextItem)
        .leftJoin(user, eq(user.id, sessionContextItem.createdByUserId))
        .leftJoin(actor, eq(actor.id, sessionContextItem.createdByActorId))
        .where(eq(ownerColumn(target), target.id))
        .orderBy(asc(sessionContextItem.createdAt), asc(sessionContextItem.id))
    : [];
  return {
    items: rows.map((row) => toItemOut(row.item, row.actorName ?? row.userName)),
    canAdd: access.canAdd,
    canSave: access.canSave,
  };
}

/** Refuse an addition the caller may not make, or one the work has no room for. */
async function assertCanAdd(access: ContextAccess): Promise<void> {
  if (!access.live) throw new ConflictError('This work has ended.', 'athena_work_ended');
  if (!access.canAdd) throw new CapabilityError();
  const [held] = await db
    .select({ items: count() })
    .from(sessionContextItem)
    .where(eq(ownerColumn(access.target), access.target.id));
  if ((held?.items ?? 0) >= SESSION_CONTEXT_ITEM_LIMIT) {
    throw new ConflictError(
      `This work already has ${String(SESSION_CONTEXT_ITEM_LIMIT)} items of context.`,
      'context_full',
    );
  }
}

async function insertItem(
  caller: ContextCaller,
  access: ContextAccess,
  values: ContextValues,
): Promise<SessionContextItemOut> {
  const [row] = await db
    .insert(sessionContextItem)
    .values({
      ...values,
      organizationId: access.organizationId,
      sessionId: access.target.kind === 'session' ? access.target.id : null,
      claimId: access.target.kind === 'claim' ? access.target.id : null,
      createdByUserId: caller.kind === 'user' ? caller.userId : null,
      createdByActorId: caller.kind === 'agent' ? caller.actorId : null,
    })
    .returning();
  /* v8 ignore next -- @preserve defensive: insert always returns a row */
  if (!row) throw new Error('session context insert returned no row');
  return toItemOut(row, null);
}

/** Add pasted text or a link to a piece of work. */
export async function addContextContent(
  caller: ContextCaller,
  target: SessionContextTarget,
  content: SessionContextContent,
): Promise<SessionContextItemOut> {
  const access = await contextAccess(caller, target);
  await assertCanAdd(access);
  return insertItem(
    caller,
    access,
    content.kind === 'text'
      ? {
          id: genId(),
          kind: 'text',
          title: content.title ?? titleFromText(content.text),
          body: content.text,
        }
      : { id: genId(), kind: 'url', title: content.title ?? content.url, url: content.url },
  );
}

/** Add an uploaded file to a piece of work. */
export async function addContextFile(
  caller: ContextCaller,
  target: SessionContextTarget,
  file: ContextFile,
): Promise<SessionContextItemOut> {
  const access = await contextAccess(caller, target);
  await assertCanAdd(access);
  const id = genId();
  const blobKey = `session-context/${id}/${randomUUID()}`;
  await getContainer().blob.put(blobKey, file.bytes, file.mimeType);
  try {
    return await insertItem(caller, access, {
      id,
      kind: 'file',
      title: file.name,
      blobKey,
      fileName: file.name,
      mimeType: file.mimeType,
      byteSize: file.bytes.byteLength,
    });
  } catch (error) {
    await getContainer().blob.delete(blobKey);
    throw error;
  }
}

/** One item and the caller's access to the work it is on. */
interface AccessibleItem {
  readonly row: SessionContextRow;
  readonly access: ContextAccess;
}

/** Load an item through the work it is on, so its id alone reveals nothing. */
async function accessibleItem(caller: ContextCaller, itemId: string): Promise<AccessibleItem> {
  const [row] = await db
    .select()
    .from(sessionContextItem)
    .where(eq(sessionContextItem.id, itemId))
    .limit(1);
  const target: SessionContextTarget | null = row?.sessionId
    ? { kind: 'session', id: row.sessionId }
    : row?.claimId
      ? { kind: 'claim', id: row.claimId }
      : null;
  if (!row || !target) throw new NotFoundError('Context not found');
  const access = await contextAccess(caller, target);
  if (!access.live) throw new NotFoundError('Context not found');
  return { row, access };
}

/** Read the bytes of a context file the caller can see. */
export async function readContextFile(caller: ContextCaller, itemId: string): Promise<ContextFile> {
  const { row } = await accessibleItem(caller, itemId);
  const bytes = row.blobKey === null ? null : await getContainer().blob.get(row.blobKey);
  if (!bytes) throw new NotFoundError('Context not found');
  return {
    name: row.fileName ?? row.title,
    mimeType: row.mimeType ?? 'application/octet-stream',
    bytes,
  };
}

/** Remove one item now instead of waiting for the work to end. */
export async function removeContextItem(caller: ContextCaller, itemId: string): Promise<void> {
  const { row, access } = await accessibleItem(caller, itemId);
  if (!access.canAdd) throw new CapabilityError();
  await deleteContextItems([row.id]);
}

/** The file a saved item becomes: its own bytes, or its text as Markdown. */
async function fileToSave(row: SessionContextRow): Promise<ContextFile> {
  if (row.kind === 'text') {
    return {
      name: `${row.title.replace(/[\\/:*?"<>|…]+/g, ' ').trim() || 'Notes'}.md`,
      mimeType: 'text/markdown',
      bytes: new TextEncoder().encode(row.body ?? ''),
    };
  }
  const bytes = row.blobKey === null ? null : await getContainer().blob.get(row.blobKey);
  if (!bytes) throw new NotFoundError('Context not found');
  return {
    name: row.fileName ?? row.title,
    mimeType: row.mimeType ?? 'application/octet-stream',
    bytes,
  };
}

/**
 * Save an item as a resource on the work's task, where it outlives the work.
 *
 * @remarks
 * The item stays in the context too, because the agent may still be reading it. Saving again
 * returns the item as it is.
 */
export async function saveContextItem(
  caller: ContextCaller,
  itemId: string,
): Promise<SessionContextItemOut> {
  const { row, access } = await accessibleItem(caller, itemId);
  if (row.attachmentId !== null) return toItemOut(row, null);
  const { organizationId: orgId, actorId, taskId } = access;
  if (!access.canSave || orgId === null || actorId === null || taskId === null) {
    throw new CapabilityError();
  }
  const attachmentId = await attachItem({ orgId, actorId, taskId, row });
  await db
    .update(sessionContextItem)
    .set({ attachmentId })
    .where(eq(sessionContextItem.id, row.id));
  return toItemOut({ ...row, attachmentId }, null);
}

/** Where a saved item goes, and the item itself. */
interface AttachItemInput {
  readonly orgId: string;
  readonly actorId: string;
  readonly taskId: string;
  readonly row: SessionContextRow;
}

/** Make the task attachment for one item and return its id. */
async function attachItem({ orgId, actorId, taskId, row }: AttachItemInput): Promise<string> {
  if (row.kind === 'url' && row.url !== null) {
    const task = await loadTask(orgId, taskId);
    const saved = await createTaskAttachment(
      { orgId, actorId, task },
      { kind: 'url', title: row.title, url: row.url },
    );
    return saved.id;
  }
  const file = await fileToSave(row);
  const { row: saved } = await uploadBuffered(
    orgId,
    actorId,
    {
      fileName: file.name,
      title: row.title,
      mimeType: file.mimeType,
      destination: { kind: 'work', subjectType: 'task', subjectId: taskId },
    },
    file.bytes,
  );
  return saved.id;
}
