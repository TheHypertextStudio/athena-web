/** Context handed to a piece of agent work, deleted when that work ends. */
import { sql } from 'drizzle-orm';
import { check, index, integer, pgTable, text, timestamp } from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { agentSession } from './agents';
import { user } from './auth';
import { actor, organization } from './identity';
import { workClaim } from './work-claim';

/** The forms context takes: pasted text, a web link, or an uploaded file. */
export type SessionContextKind = 'text' | 'url' | 'file';

/**
 * One item of context on an agent session or a work-queue claim.
 *
 * @remarks
 * Deleting the session or claim leaves the row with no owner rather than removing it, because the
 * row is the only record of the file bytes it holds. The sweep deletes ownerless rows with their
 * files, exactly as it does for work that has ended.
 */
export const sessionContextItem = pgTable(
  'session_context_item',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    sessionId: text('session_id').references(() => agentSession.id, { onDelete: 'set null' }),
    claimId: text('claim_id').references(() => workClaim.id, { onDelete: 'set null' }),
    /** The workspace the work is in; null for Athena's private work outside any workspace. */
    organizationId: text('organization_id').references(() => organization.id, {
      onDelete: 'set null',
    }),
    kind: text('kind').$type<SessionContextKind>().notNull(),
    title: text('title').notNull(),
    body: text('body'),
    url: text('url'),
    blobKey: text('blob_key'),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    byteSize: integer('byte_size'),
    createdByUserId: text('created_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    /** The agent that added it, when an agent did. */
    createdByActorId: text('created_by_actor_id').references(() => actor.id, {
      onDelete: 'set null',
    }),
    /** The task attachment made when someone saved this item. */
    attachmentId: text('attachment_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index('session_context_item_session_idx').on(t.sessionId, t.createdAt),
    index('session_context_item_claim_idx').on(t.claimId, t.createdAt),
    check('session_context_item_owner_check', sql`num_nonnulls(${t.sessionId}, ${t.claimId}) <= 1`),
    check(
      'session_context_item_content_check',
      sql`(${t.kind} = 'text' and ${t.body} is not null) or (${t.kind} = 'url' and ${t.url} is not null) or (${t.kind} = 'file' and ${t.blobKey} is not null and ${t.fileName} is not null and ${t.mimeType} is not null and ${t.byteSize} is not null)`,
    ),
  ],
);
