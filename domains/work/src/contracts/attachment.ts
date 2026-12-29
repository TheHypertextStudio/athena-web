/**
 * `domain packages` — Attachment slice DTOs.
 *
 * @remarks
 * An attachment is a typed reference from a subject to an external or
 * stored resource. `url` attachments are dumb pointers (a pasted link + fetched
 * title/favicon); `email` attachments are integration-backed pointers (the content stays in
 * Gmail); `calendar_event` attachments point at cached first-party Google Calendar context;
 * `file` attachments are uploaded files whose bytes live in blob storage (downloaded through the
 * API). The conceptual model lives in `docs/engineering/specs/email-to-task.md`.
 */
import { z } from 'zod';

import { AttachmentId } from '../ids';
import { OrganizationId } from '@docket/identity-access/ids';

/** Maximum inline or legacy multipart body size; resumable files use MAX_UPLOAD_BYTES. */
export const MAX_ATTACHMENT_BYTES = 4 * 1024 * 1024;
/** Maximum accepted file size, independent of inline transport limits. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;
/** Recommended bounded transfer chunk (a multiple of the provider’s 256 KiB alignment). */
export const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

/** The polymorphic subject kinds an Attachment can attach to. */
export const AttachmentSubjectType = z.enum([
  'task',
  'initiative',
  'project',
  'program',
  'draft',
  'comment',
  'update',
]);
/** Attachment subject-type value. */
export type AttachmentSubjectType = z.infer<typeof AttachmentSubjectType>;

/** Work records that can directly own attached context, distinct from drafts and posts. */
export const WorkResourceSubjectType = AttachmentSubjectType.extract([
  'task',
  'project',
  'program',
  'initiative',
]);
/** A direct work-resource destination. */
export type WorkResourceSubjectType = z.infer<typeof WorkResourceSubjectType>;

/**
 * The kind of resource an Attachment references.
 *
 * @remarks
 * `athena_email` is a message Docket received at Athena's own address, stored in full in
 * `athena_inbound_message` and referenced by `externalId`. It is a distinct value from `email`
 * (an integration-backed Gmail pointer) because the two live in different stores with different
 * lifetimes — see `packages/db/src/schema/athena-mail.ts`.
 */
export const AttachmentKind = z.enum([
  'email',
  'url',
  'calendar_event',
  'file',
  'athena_email',
  'slack_thread',
]);
/** Attachment kind value. */
export type AttachmentKind = z.infer<typeof AttachmentKind>;

/**
 * The kinds an attachment can be *created* as through the JSON create endpoint. `file` is excluded:
 * file bytes are uploaded via the dedicated multipart upload route, never created from a JSON body.
 */
export const AttachmentPointerKind = z.enum(['email', 'url', 'calendar_event']);
/** Attachment pointer-kind value. */
export type AttachmentPointerKind = z.infer<typeof AttachmentPointerKind>;

/**
 * Body for creating an Attachment on a task. The subject (`task` + the task id) comes from
 * the route, never the body.
 *
 * @remarks
 * A `url` attachment requires `url`; an `email` attachment requires both `sourceIntegrationId`
 * and `externalId` (the Gmail thread id); a `calendar_event` attachment requires the external
 * Google event id, with first-party calendar context stored in metadata.
 */
export const AttachmentCreate = z
  .object({
    kind: AttachmentPointerKind.describe(
      "Resource kind: 'url' (a dumb link pointer), 'email' (an integration-backed Gmail-thread pointer), or 'calendar_event' (a first-party Google Calendar event pointer). File uploads use the dedicated upload route, not this endpoint. Determines which other fields are required.",
    ),
    title: z
      .string()
      .min(1)
      .describe(
        'Human label for the attachment (e.g. the page title or email subject). Required, non-empty.',
      ),
    url: z
      .url()
      .optional()
      .describe(
        'The link target. Required when `kind` is `url`; ignored for `email`. Must be a valid URL.',
      ),
    sourceIntegrationId: z
      .string()
      .min(1)
      .optional()
      .describe(
        'Id of the integration backing an `email` attachment. Required (with `externalId`) when `kind` is `email`.',
      ),
    externalId: z
      .string()
      .min(1)
      .optional()
      .describe(
        'The external resource id — for `email`, the Gmail thread id; for `calendar_event`, the Google event id.',
      ),
    metadata: z
      .record(z.string(), z.unknown())
      .optional()
      .describe(
        'Optional free-form JSON bag of kind-specific extras (e.g. fetched favicon, sender, snippet).',
      ),
  })
  .refine((v) => v.kind !== 'url' || v.url !== undefined, {
    path: ['url'],
    message: 'A url attachment requires a url',
  })
  .refine(
    (v) =>
      v.kind !== 'email' || (v.sourceIntegrationId !== undefined && v.externalId !== undefined),
    {
      path: ['externalId'],
      message: 'An email attachment requires sourceIntegrationId and externalId',
    },
  )
  .refine((v) => v.kind !== 'calendar_event' || v.externalId !== undefined, {
    path: ['externalId'],
    message: 'A calendar event attachment requires externalId',
  })
  .meta({ id: 'AttachmentCreate', description: 'Attach a resource to a task.' });
/** Validated attachment-create body. */
export type AttachmentCreate = z.infer<typeof AttachmentCreate>;

/** What a resource is for in its work. */
export const ResourcePurpose = z
  .enum(['guidance', 'decision', 'reference', 'question'])
  .describe(
    "What the resource is for: 'guidance' to follow, a 'decision' already made, 'reference' material, or an open 'question'.",
  );
/** Resource purpose value. */
export type ResourcePurpose = z.infer<typeof ResourcePurpose>;

/** Longest accepted note on one resource. */
export const MAX_RESOURCE_NOTE_LENGTH = 4000;

/** A person's account of why one resource matters to its work. */
export const ResourceNote = z
  .string()
  .trim()
  .max(MAX_RESOURCE_NOTE_LENGTH)
  .describe('Why the resource matters to this work. An empty string means no note.');

/** Purpose and note changes for one work resource; omitted fields keep their value. */
export const ResourceDetailsPatch = z
  .object({ purpose: ResourcePurpose.optional(), note: ResourceNote.optional() })
  .refine((value) => value.purpose !== undefined || value.note !== undefined, {
    message: 'Change the purpose, the note or both.',
  })
  .meta({ id: 'ResourceDetailsPatch', description: 'Change what a resource is for.' });
/** Validated resource-details change. */
export type ResourceDetailsPatch = z.infer<typeof ResourceDetailsPatch>;

/** Full attachment representation returned by reads. */
export const AttachmentOut = z
  .object({
    id: AttachmentId.describe('Opaque attachment id.'),
    organizationId: OrganizationId.describe('Owning org id (the tenant key).'),
    subjectType: AttachmentSubjectType.describe('Kind of subject the attachment hangs off.'),
    subjectId: z.string().describe('Id of the subject (the host task) the attachment belongs to.'),
    kind: AttachmentKind.describe("Resource kind: 'url', 'email', 'calendar_event', or 'file'."),
    title: z.string().describe('Human label for the attachment.'),
    url: z
      .string()
      .nullable()
      .describe('Link target for a `url` attachment; null for integration-backed kinds.'),
    sourceIntegrationId: z
      .string()
      .nullable()
      .describe('Backing integration id for an `email` attachment; null for other kinds.'),
    externalId: z
      .string()
      .nullable()
      .describe('External resource id (e.g. Gmail thread id or Google event id); null for `url`.'),
    metadata: z
      .record(z.string(), z.unknown())
      .nullable()
      .describe('Free-form JSON bag of kind-specific extras; null when none.'),
    fileName: z
      .string()
      .nullable()
      .describe('Original filename of a `file` attachment; null for other kinds.'),
    mimeType: z
      .string()
      .nullable()
      .describe(
        'MIME type of a `file` attachment (drives content-typed download); null otherwise.',
      ),
    byteSize: z
      .number()
      .int()
      .nullable()
      .describe('Size in bytes of a `file` attachment; null for other kinds.'),
    purpose: ResourcePurpose,
    note: z.string().describe('Why the resource matters to its work; empty when nobody wrote one.'),
    createdAt: z.string().describe('Creation timestamp (ISO 8601); attachments list oldest-first.'),
  })
  .meta({ id: 'AttachmentOut', description: 'An attachment on a subject.' });
/** Attachment representation value. */
export type AttachmentOut = z.infer<typeof AttachmentOut>;

/** Resources a piece of work reads by reference from one parent record. */
export const InheritedResources = z
  .object({
    subjectType: WorkResourceSubjectType.describe('Kind of parent record that owns the resources.'),
    subjectId: z.string().describe('Id of the parent record.'),
    name: z.string().describe('Name of the parent record.'),
    items: z.array(AttachmentOut).describe('The parent record’s resources, oldest first.'),
  })
  .meta({
    id: 'InheritedResources',
    description: 'One parent record’s resources, shown in its child without copying.',
  });
/** Inherited resource group value. */
export type InheritedResources = z.infer<typeof InheritedResources>;

/** Every readable parent's resources for one piece of work. */
export const InheritedResourcesOut = z
  .object({ groups: z.array(InheritedResources) })
  .meta({ id: 'InheritedResourcesOut', description: 'Resources shared from parent records.' });
/** Inherited resource response value. */
export type InheritedResourcesOut = z.infer<typeof InheritedResourcesOut>;

/** Acknowledgement returned when an Attachment is removed. */
export const AttachmentRemoved = z
  .object({
    id: AttachmentId.describe('Id of the removed attachment.'),
    removed: z.literal(true).describe('Always `true`; confirms the attachment was hard-deleted.'),
  })
  .meta({ id: 'AttachmentRemoved', description: 'A removed-attachment acknowledgement.' });
/** Removal acknowledgement value. */
export type AttachmentRemoved = z.infer<typeof AttachmentRemoved>;

/** Uploaded file IDs claimed atomically when a comment or update is posted. */
export const DeliverableIds = z
  .array(AttachmentId)
  .max(10)
  .refine((ids) => new Set(ids).size === ids.length, { message: 'Choose each file only once.' })
  .optional()
  .describe(
    'Up to ten private upload IDs returned by upload_deliverable. Files must belong to the current performer and may be attached only once.',
  );

/** Safe metadata and an authenticated download URL for one deliverable. */
export const DeliverableOut = z.object({
  id: AttachmentId,
  title: z.string(),
  fileName: z.string(),
  mimeType: z.string(),
  byteSize: z.number().int(),
  downloadUrl: z.string(),
  previewUrl: z.string().min(1).optional(),
});
/** A file selected for, or attached to, a comment or update. */
export type DeliverableOut = z.infer<typeof DeliverableOut>;

/** A recoverable private upload owned by the current performer and expiring automatically. */
export const DeliverableDraftOut = DeliverableOut.extend({
  expiresAt: z.iso.datetime(),
}).meta({ id: 'DeliverableDraftOut', description: 'A private upload awaiting attachment.' });
/** Recoverable private upload value. */
export type DeliverableDraftOut = z.infer<typeof DeliverableDraftOut>;

/** Short-lived capability for streaming one private draft file from an agent workspace. */
export const DeliverableUploadSessionOut = z
  .object({
    uploadUrl: z.url(),
    uploadToken: z.string().min(32),
    fileName: z.string().min(1),
    expiresAt: z.iso.datetime(),
  })
  .meta({
    id: 'DeliverableUploadSessionOut',
    description: 'A short-lived token and URL for one scoped multipart upload.',
  });
/** Upload capability returned by the agent session creation tool. */
export type DeliverableUploadSessionOut = z.infer<typeof DeliverableUploadSessionOut>;
