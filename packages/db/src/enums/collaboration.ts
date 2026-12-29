/**
 * `@docket/db` — Comments, updates, attachments, mentions, document images,
 * change sets, and external resource reference enums.
 */
import { pgEnum } from 'drizzle-orm/pg-core';

/** Which entity an Update posts status about. */
export const updateSubjectType = pgEnum('update_subject_type', [
  'project',
  'program',
  'initiative',
]);

/** Which entity a Comment is attached to (polymorphic subject). */
export const commentSubjectType = pgEnum('comment_subject_type', [
  'task',
  'project',
  'program',
  'initiative',
  'cycle',
]);

/**
 * Which entity an Attachment is attached to (polymorphic subject).
 *
 * @remarks
 * Only `task` ships in v1; the enum exists so the subject can widen (calendar events,
 * projects) without reshaping the table — mirroring {@link commentSubjectType}.
 */
export const attachmentSubjectType = pgEnum('attachment_subject_type', [
  'task',
  'initiative',
  'project',
  'draft',
  'comment',
  'update',
  'program',
]);

/**
 * The kind of resource an Attachment references.
 *
 * @remarks
 * `email` is an integration-backed pointer (content stays in Gmail; we hold metadata + a
 * snapshot snippet and fetch on demand). `url` is a dumb pointer (a pasted link + fetched
 * title/favicon). `calendar_event` is a first-party Google Calendar event pointer used when
 * a user creates a task from an event. `file` is an uploaded file whose bytes live in blob
 * storage (`blob_key`) with `file_name`/`mime_type`/`byte_size` metadata on the row.
 *
 * `athena_email` is a message Docket itself received at Athena's address, whose content Docket
 * owns outright (`athena_inbound_message`, referenced by `external_id`). It is a separate value
 * from `email` precisely because the two are separate stores with separate lifetimes: `email`
 * dies with its integration and dedupes on `(source_integration_id, external_id)`, and an
 * Athena-received message belongs to no integration at all.
 */
export const attachmentKind = pgEnum('attachment_kind', [
  'email',
  'url',
  'calendar_event',
  'file',
  'athena_email',
  'slack_thread',
]);

/**
 * Lifecycle of an Athena-synthesized task suggestion drawn from an email.
 *
 * @remarks
 * `pending` until the user acts in triage: `accepted` materializes a real task (and stamps
 * `createdTaskId`), `dismissed` discards it. A suggestion is never a task — see the
 * email-to-task spec §2.
 */
export const emailSuggestionStatus = pgEnum('email_suggestion_status', [
  'pending',
  'accepted',
  'dismissed',
  'expired',
]);

/**
 * What a change set did to one entity.
 *
 * @remarks
 * `link` covers edges that are not rows a caller edits — a dependency, an initiative association —
 * where reversing means removing the edge rather than restoring a prior column value. `delete`
 * covers a row that is removed outright rather than archived, such as a milestone: reversing it
 * re-inserts the recorded row under its original id.
 */
export const changeSetOp = pgEnum('change_set_op', [
  'create',
  'update',
  'archive',
  'link',
  'delete',
]);

/**
 * Which system owns an `externalResource`.
 *
 * @remarks
 * Mirrors `RESOURCE_PROVIDERS` in `domain packages`, which is the registry every other layer reads;
 * a test asserts the two agree so adding a source without a migration fails loudly. `web` is the
 * generic case — any URL no provider claims, unfurled over HTTP with no credential.
 *
 * A source appears here as soon as Docket can *recognize* its URLs, which is earlier than it can
 * search them: recognition alone gives a pasted link the right label, the right dedupe key, and an
 * honest "needs a connection" state instead of a blind fetch into a sign-in page.
 */
export const resourceProvider = pgEnum('resource_provider', [
  'web',
  'google_drive',
  'onedrive',
  'sharepoint',
  'notion',
  'dropbox',
  'box',
  'figma',
  'confluence',
  'jira',
  'github',
  'linear',
  'loom',
  'youtube',
  'miro',
  'canva',
  'coda',
  'airtable',
]);

/**
 * The app-owned shape of a referenced resource, used to pick its glyph and label.
 *
 * @remarks
 * Deliberately a closed Docket taxonomy rather than a MIME type or a provider string: the
 * hovercard renders from this, and a provider that invents a new document flavor must be mapped
 * into these terms by its adapter rather than leaking a raw value into the UI. `unknown` is the
 * honest state for a resource whose unfurl has not resolved yet — never a fabricated guess.
 */
export const externalResourceType = pgEnum('external_resource_type', [
  'document',
  'spreadsheet',
  'presentation',
  'folder',
  'pdf',
  'image',
  'video',
  'file',
  'issue',
  'message',
  'event',
  'page',
  'unknown',
]);

/**
 * How far metadata resolution got for an `externalResource`.
 *
 * @remarks
 * `pending` is the state every row is born in, because the write path never makes a network
 * call. The three terminal-until-something-changes states are distinguished because the UI says
 * a different true thing for each: `forbidden` means the credential is live but the user cannot
 * see the resource, `requires_connection` means we recognized the provider but hold no
 * credential for it, and `unsupported` means the URL is not something we can unfurl at all
 * (a non-HTTPS scheme, or a content type we refuse to parse). `failed` is the retry-exhausted
 * bucket.
 */
export const resourceUnfurlStatus = pgEnum('resource_unfurl_status', [
  'pending',
  'ok',
  'forbidden',
  'requires_connection',
  'unsupported',
  'failed',
]);

/**
 * The entity whose prose a `mention` was authored in.
 *
 * @remarks
 * Polymorphic on `(subjectType, subjectId)` like {@link commentSubjectType} and
 * {@link attachmentSubjectType}. Every member here must have a Markdown-bearing column that
 * `reconcileMentions` knows how to read; adding a member without adding it to `MARKDOWN_FIELDS`
 * produces a subject whose mentions are silently never extracted.
 */
export const mentionSubjectType = pgEnum('mention_subject_type', [
  'task',
  'project',
  'program',
  'initiative',
  'comment',
  'update',
  'team',
]);

/** The persisted prose subjects that can reference an uploaded document image. */
export const documentImageSubjectType = pgEnum('document_image_subject_type', [
  'task',
  'project',
  'program',
  'initiative',
  'team',
  'milestone',
  'comment',
  'update',
  'template',
]);

/**
 * Which arm of a `mention` carries its target.
 *
 * @remarks
 * The two arms are enforced by CHECK constraints rather than trusted: `entity` requires
 * `targetEntityKind` + `targetEntityId` and forbids `externalResourceId`, and `external` requires
 * the inverse. The discriminator exists so a query can filter without testing three columns for
 * null; it is not the boundary — the boundary is the pair of constraints plus the discriminated
 * union in `apps/api/src/contracts/mention.ts`.
 */
export const mentionTargetKind = pgEnum('mention_target_kind', ['entity', 'external']);

/**
 * The kind of Docket entity an internal `mention` points at.
 *
 * @remarks
 * Its own enum rather than a reuse of `resourceKind`, which is the authz grant-target enum and
 * carries permission semantics that must not widen as a side effect of making something
 * mentionable. It is also deliberately not MCP's `READABLE_TYPES`, for the mirror-image reason:
 * widening that set would expand the MCP resource surface. Every member must have an entry in
 * the mention href map, which an exhaustiveness test enforces.
 */
export const mentionEntityKind = pgEnum('mention_entity_kind', [
  'task',
  'project',
  'program',
  'initiative',
  'cycle',
  'milestone',
  'team',
  'actor',
  'agent_session',
  'comment',
  'update',
]);
