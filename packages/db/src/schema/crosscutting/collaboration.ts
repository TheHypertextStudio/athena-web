/**
 * `@docket/db` — crosscutting label, status-update, comment, attachment, and document-image tables.
 *
 * @remarks
 * Extracted from `schema/crosscutting.ts`: holds taxonomy (`label_group`, `label`) and
 * polymorphic collaboration/content entities (`update`, `comment`, `attachment`,
 * `attachment_blob_cleanup`, `document_image`).
 */
import { sql } from 'drizzle-orm';
import type { ChangeOrigin } from '@docket/work/provenance-contract';
import {
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import {
  attachmentKind,
  attachmentSubjectType,
  commentSubjectType,
  health,
  updateSubjectType,
} from '../../enums';
import { genId } from '../../id';
import { actor, auditColumns, organization, team } from '../identity';
import { integration } from './integrations';

/**
 * A named set of related labels, and the only place label *exclusivity* can be recorded.
 *
 * @remarks
 * A group is what lets an org express a single-select dimension — `Type: Bug | Feature`,
 * `Stage: Discovery | Build | Launch` — without Docket growing a custom-field engine. That
 * is the whole reason this table exists: {@link label.group}, the legacy free-text cluster
 * key, can say *which* labels belong together but has nowhere to say that picking one must
 * release the others.
 *
 * `exclusive` defaults to `true` because a group whose members can all coexist is just a
 * visual clustering, and clustering was already available for free. Choosing the stronger
 * meaning as the default keeps the weaker one an explicit opt-out.
 *
 * Exclusivity is enforced in the write path (`applyLabels`), never in the picker alone — a
 * label attached by an automation rule, an MCP tool, or the Linear reconciler has to obey
 * the same rule a human does, or the invariant is decorative.
 *
 * Scope mirrors {@link label} exactly: org-global when `teamId` is null, else team-scoped,
 * with the same partial-unique pair. A group and its members must share one scope; the API
 * rejects a mixed set rather than silently splitting a dimension across two pickers.
 */
export const labelGroup = pgTable(
  'label_group',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    /** When true (the default), applying one member releases every other member. */
    exclusive: boolean('exclusive').notNull().default(true),
    /** Manual display order within the org's settings + pickers; ties break on `name`. */
    sortOrder: integer('sort_order').notNull().default(0),
    teamId: text('team_id').references(() => team.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex('label_group_org_name_global_uq')
      .on(t.organizationId, t.name)
      .where(sql`${t.teamId} is null`),
    uniqueIndex('label_group_team_name_uq')
      .on(t.teamId, t.name)
      .where(sql`${t.teamId} is not null`),
  ],
);

/**
 * A label; org-global when `teamId` is null, otherwise team-scoped (two partial uniques).
 *
 * @remarks
 * `sourceIntegrationId`/`externalId` are the mirror-provenance columns for labels pulled
 * from an integration (e.g. Linear). Unlike `task`/`project`/`cycle`, there is no `source`
 * enum here — presence of `externalId` is itself the linked/native discriminator, since a
 * label has no other native-vs-linked lifecycle to distinguish.
 *
 * `color` holds a {@link LabelColorKey} palette token (`blue`, `amber`, …), not a hex
 * string. One fixed color cannot read against both themes — app surfaces run L 0.98–0.90 in
 * light and L 0.175–0.36 in dark — so the token resolves through `LABEL_COLORS` to a
 * light/dark pair at render time. Rows mirrored from a provider may still hold a legacy hex;
 * readers snap those to the nearest token rather than failing.
 *
 * {@link label.group} is a **legacy** free-text cluster key that no code has ever written —
 * it shipped with the table, was never wired to a UI, and is superseded by
 * {@link label.groupId}. It is left in place rather than dropped because dropping a column is
 * the one irreversible migration, and an always-null column costs nothing. Do not start
 * writing it; `groupId` is the authority.
 */
export const label = pgTable(
  'label',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    color: text('color').notNull(),
    /** @deprecated Legacy, always null. Use {@link label.groupId}. */
    group: text('group'),
    groupId: text('group_id').references(() => labelGroup.id, { onDelete: 'set null' }),
    teamId: text('team_id').references(() => team.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    sourceIntegrationId: text('source_integration_id').references(() => integration.id, {
      onDelete: 'set null',
    }),
    externalId: text('external_id'),
  },
  (t) => [
    uniqueIndex('label_org_name_global_uq')
      .on(t.organizationId, t.name)
      .where(sql`${t.teamId} is null`),
    uniqueIndex('label_team_name_uq')
      .on(t.teamId, t.name)
      .where(sql`${t.teamId} is not null`),
    uniqueIndex('label_source_uq')
      .on(t.sourceIntegrationId, t.externalId)
      .where(sql`${t.externalId} is not null`),
    // The settings page and every grouped picker read the org's labels bucketed by group.
    index('label_org_group_idx').on(t.organizationId, t.groupId),
  ],
);

/** A periodic status post on a Project/Program/Initiative; the latest sets its health. */
export const update = pgTable(
  'update',
  {
    ...auditColumns(),
    authorId: text('author_id').references(() => actor.id, { onDelete: 'set null' }),
    origin: jsonb('origin').$type<ChangeOrigin>(),
    subjectType: updateSubjectType('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    health: health('health'),
    body: text('body').notNull(),
  },
  (t) => [index('update_subject_idx').on(t.subjectType, t.subjectId)],
);

/** A comment on a polymorphic subject; agents post as their Actor. */
export const comment = pgTable(
  'comment',
  {
    ...auditColumns(),
    authorId: text('author_id').references(() => actor.id, { onDelete: 'set null' }),
    origin: jsonb('origin').$type<ChangeOrigin>(),
    subjectType: commentSubjectType('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    body: text('body').notNull(),
    parentCommentId: text('parent_comment_id'),
    editedAt: timestamp('edited_at'),
    editedById: text('edited_by_id').references(() => actor.id, { onDelete: 'set null' }),
    editedOrigin: jsonb('edited_origin').$type<ChangeOrigin>(),
  },
  (t) => [index('comment_subject_idx').on(t.subjectType, t.subjectId)],
);

/**
 * A typed reference from a polymorphic subject (a task, for now) to an external/stored
 * resource — the general attachment model.
 *
 * @remarks
 * Polymorphic on `(subjectType, subjectId)` like {@link comment}. `kind` selects the shape:
 * an `email` attachment is an integration-backed pointer (content lives in Gmail; we keep
 * `metadata` + a snapshot snippet and fetch the thread on demand via the already-granted
 * read scope), while a `url` attachment is a dumb pointer (the pasted link + fetched
 * title/favicon). The partial-unique `(sourceIntegrationId, externalId)` index dedupes
 * email attachments so one Gmail thread attaches at most once. A `file` attachment is an
 * uploaded file whose bytes live in blob storage under `blobKey`, with `fileName`/`mimeType`/
 * `byteSize` on the row for display and content-typed download. `lastEmailStateAction*` is
 * the write-back action ledger (mirroring the task provenance `lastPushedAt`) that keeps
 * lifecycle automations idempotent — see `docs/engineering/specs/email-to-task.md`.
 */
export const attachment = pgTable(
  'attachment',
  {
    ...auditColumns(),
    subjectType: attachmentSubjectType('subject_type').notNull(),
    subjectId: text('subject_id').notNull(),
    kind: attachmentKind('kind').notNull(),
    title: text('title').notNull(),
    url: text('url'),
    sourceIntegrationId: text('source_integration_id').references(() => integration.id, {
      onDelete: 'set null',
    }),
    externalId: text('external_id'),
    metadata: jsonb('metadata'),
    /**
     * The shared `external_resource` row holding this attachment's fetched metadata, when it has
     * one. Set for `url` attachments so a hand-added link renders with the same favicon, site
     * name, and preview as a link someone `@`-mentioned, rather than as a bare title.
     *
     * Plain text rather than a real FK: `external_resource` lives in `schema/resources.ts`, which
     * already imports this island for {@link integration}, and drizzle cannot express the back
     * reference without a circular import. Same precedent as
     * `emailSuggestion.createdTaskId`. Nothing deletes `external_resource` rows, so the id
     * cannot dangle.
     */
    externalResourceId: text('external_resource_id'),
    // `file` kind: bytes in blob storage under `blobKey`, with display/download metadata.
    blobKey: text('blob_key'),
    fileName: text('file_name'),
    mimeType: text('mime_type'),
    byteSize: integer('byte_size'),
    draftOwnerActorId: text('draft_owner_actor_id'),
    draftOwnerPerformerKind: text('draft_owner_performer_kind'),
    draftOwnerPerformerId: text('draft_owner_performer_id'),
    draftOwnerClientId: text('draft_owner_client_id'),
    draftExpiresAt: timestamp('draft_expires_at', { withTimezone: true }),
    draftUploadId: text('draft_upload_id'),
    draftUploadHash: text('draft_upload_hash'),
    lastEmailStateAction: text('last_email_state_action'),
    lastEmailStateActionAt: timestamp('last_email_state_action_at'),
    /** What the resource is for in its work: guidance, a decision, reference material or a question. */
    purpose: text('purpose', { enum: ['guidance', 'decision', 'reference', 'question'] })
      .notNull()
      .default('reference'),
    /** Optional words from a person about why the resource matters to this work. */
    note: text('note').notNull().default(''),
  },
  (t) => [
    index('attachment_subject_idx').on(t.subjectType, t.subjectId),
    index('attachment_draft_owner_idx')
      .on(t.organizationId, t.draftOwnerActorId, t.draftExpiresAt)
      .where(sql`${t.draftExpiresAt} is not null`),
    uniqueIndex('attachment_draft_upload_uq')
      .on(t.organizationId, t.draftUploadId)
      .where(sql`${t.draftUploadId} is not null`),
    check(
      'attachment_draft_owner_check',
      sql`(${t.subjectType}::text = 'draft' and ${t.draftOwnerActorId} is not null and ${t.draftOwnerPerformerKind} is not null and ${t.draftExpiresAt} is not null) or (${t.subjectType}::text <> 'draft' and ${t.draftOwnerActorId} is null and ${t.draftOwnerPerformerKind} is null and ${t.draftOwnerPerformerId} is null and ${t.draftOwnerClientId} is null and ${t.draftExpiresAt} is null and ${t.draftUploadId} is null and ${t.draftUploadHash} is null)`,
    ),
    check(
      'attachment_draft_upload_check',
      sql`(${t.subjectType}::text = 'draft' and ((${t.draftUploadId} is null and ${t.draftUploadHash} is null) or (${t.draftUploadId} is not null and ${t.draftUploadHash} is not null))) or (${t.subjectType}::text <> 'draft' and ${t.draftUploadId} is null and ${t.draftUploadHash} is null)`,
    ),
    uniqueIndex('attachment_source_uq')
      .on(t.sourceIntegrationId, t.externalId)
      .where(sql`${t.kind} = 'email'`),
    check(
      'attachment_purpose_check',
      sql`${t.purpose} in ('guidance', 'decision', 'reference', 'question')`,
    ),
    check('attachment_note_check', sql`length(${t.note}) <= 4000`),
  ],
);

/** Retryable deletion work for blobs whose owning attachment or draft was removed. */
export const attachmentBlobCleanup = pgTable(
  'attachment_blob_cleanup',
  {
    id: text('id').primaryKey(),
    organizationId: text('organization_id').notNull(),
    blobKey: text('blob_key').notNull().unique(),
    attempts: integer('attempts').notNull().default(0),
    nextAttemptAt: timestamp('next_attempt_at', { withTimezone: true }).notNull().defaultNow(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('attachment_blob_cleanup_due_idx').on(t.nextAttemptAt, t.id)],
);

/**
 * An image pasted or dropped into prose, stored so the Markdown that references it keeps working.
 *
 * @remarks
 * A plain org-scoped blob, held by the Markdown that names it:
 * `![alt](/v1/orgs/:orgId/images/:id)` sitting in a `description` or `body` column. Carrying the
 * reference in the prose is what lets a body be moved, copied, or quoted between entities on its
 * own, which is what makes copy and paste of a body work.
 *
 * Prose lives on seven entities plus comments and updates, so an image belongs to the workspace and
 * to no single subject. Its bytes are served inline, which is what an `<img src>` needs to render.
 *
 * `mimeType` is written from a raster allowlist enforced at the route — see `document-images` — so
 * inline serving stays safe.
 */
export const documentImage = pgTable(
  'document_image',
  {
    ...auditColumns(),
    /** Storage key the bytes live under, via the `BlobStore` port. */
    blobKey: text('blob_key').notNull(),
    /** Original filename, kept for the `alt` fallback and for diagnostics. */
    fileName: text('file_name'),
    /** The validated raster MIME type the bytes are served back with. */
    mimeType: text('mime_type').notNull(),
    /** Size in bytes, recorded so storage can be accounted for per workspace. */
    byteSize: integer('byte_size').notNull(),
  },
  (t) => [index('document_image_org_idx').on(t.organizationId)],
);

/**
 * A video, audio clip, or downloadable file embedded inline inside prose.
 *
 * @remarks
 * Org-scoped like {@link documentImage}, so descriptions carrying a
 * `<figure data-docket-media="1">` block stay portable across edits and copies. Safe video/audio
 * MIME types stream inline with Range support; all other files download with `nosniff`.
 */
export const documentMedia = pgTable(
  'document_media',
  {
    ...auditColumns(),
    blobKey: text('blob_key').notNull(),
    fileName: text('file_name').notNull(),
    mimeType: text('mime_type').notNull(),
    mediaKind: text('media_kind').notNull(),
    byteSize: integer('byte_size').notNull(),
  },
  (t) => [
    index('document_media_org_idx').on(t.organizationId),
    check('document_media_kind_check', sql`${t.mediaKind} in ('video', 'audio', 'file')`),
  ],
);
