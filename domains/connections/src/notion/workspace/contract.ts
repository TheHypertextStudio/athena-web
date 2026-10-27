/** Read-only discovery and adoption-review grammar for an existing Notion workspace. */
import { z } from 'zod';
import { normalizeNotionId } from './identity';

/** Shared work represented by the native workspace experience. */
export const NotionWorkspaceEntity = z.enum([
  'task',
  'project',
  'initiative',
  'program',
  'team',
  'person',
  'cycle',
  'milestone',
  'label',
  'update',
  'resource',
]);
/** One supported work kind. */
export type NotionWorkspaceEntity = z.infer<typeof NotionWorkspaceEntity>;

/** Completeness is explicit even when a provider cursor is unavailable. */
export const NotionDiscoveryState = z.enum(['complete', 'partial', 'unavailable']);
/** One provider read's completeness. */
export type NotionDiscoveryState = z.infer<typeof NotionDiscoveryState>;

const identifier = z.string().min(1).max(256);
const providerIdentifier = identifier.overwrite(normalizeNotionId);
const bindingOrigin = z.enum(['linked', 'mirror', 'workspace']);
const relation = z
  .object({ targetSourceId: providerIdentifier, syncedPropertyId: identifier.nullable() })
  .strict();

/** Property identity and schema semantics; values and credentials are deliberately absent. */
export const NotionWorkspaceProperty = z
  .object({
    id: identifier,
    name: z.string().max(2000),
    type: z.string().min(1).max(100),
    readOnly: z.boolean(),
    relation: relation.nullable(),
    options: z
      .array(
        z
          .object({ id: identifier, name: z.string().max(2000), group: z.string().nullable() })
          .strict(),
      )
      .max(1000),
  })
  .strict();
/** A discovered source property. */
export type NotionWorkspaceProperty = z.infer<typeof NotionWorkspaceProperty>;

const discoveredPage = z
  .object({
    pageId: providerIdentifier,
    title: z.string().max(10000).nullable(),
    lastEditedTime: z.iso.datetime({ offset: true }).nullable(),
    inTrash: z.boolean().nullable(),
  })
  .strict();
const view = z
  .object({ id: identifier, name: z.string().max(2000), type: z.string().max(100) })
  .strict();
const template = z
  .object({ id: identifier, name: z.string().max(2000), isDefault: z.boolean() })
  .strict();

/** Minimal source identity returned by provider search, never an inferred canonical binding. */
export const NotionWorkspaceSourceRef = z
  .object({
    sourceId: providerIdentifier,
    databaseId: providerIdentifier.nullable(),
    title: z.string().max(2000),
  })
  .strict();
/** A searchable source identity. */
export type NotionWorkspaceSourceRef = z.infer<typeof NotionWorkspaceSourceRef>;

/** Schema and bounded read results for one accessible or known-but-unavailable source. */
export const NotionWorkspaceSource = NotionWorkspaceSourceRef.extend({
  candidateKinds: z.array(NotionWorkspaceEntity).max(11),
  access: z.enum(['available', 'unavailable', 'pending']),
  schemaState: NotionDiscoveryState,
  properties: z.array(NotionWorkspaceProperty).max(1000),
  records: z
    .object({
      state: NotionDiscoveryState,
      items: z.array(discoveredPage).max(10000),
      nextCursor: identifier.nullable(),
    })
    .strict(),
  views: z
    .object({
      state: NotionDiscoveryState,
      items: z.array(view).max(1000),
      nextCursor: identifier.nullable(),
    })
    .strict(),
  templates: z
    .object({
      state: NotionDiscoveryState,
      items: z.array(template).max(1000),
      nextCursor: identifier.nullable(),
    })
    .strict(),
  layout: z.literal('unsupported'),
}).strict();
/** One source's read-only discovery result. */
export type NotionWorkspaceSource = z.infer<typeof NotionWorkspaceSource>;

/** Existing application provenance, not a match inferred from a Notion title or body. */
export const NotionWorkspaceBinding = z
  .object({
    entityType: NotionWorkspaceEntity,
    entityId: identifier,
    sourceId: providerIdentifier,
    pageId: providerIdentifier,
    origin: bindingOrigin,
  })
  .strict();
/** A proved source-to-domain identity. */
export type NotionWorkspaceBinding = z.infer<typeof NotionWorkspaceBinding>;

/** Tenant-scoped discovery facts. Snapshot existence grants no synchronization authority. */
export const NotionWorkspaceSnapshot = z
  .object({
    version: z.literal(1),
    organizationId: identifier,
    integrationId: identifier,
    workspaceId: providerIdentifier.nullable(),
    capturedAt: z.iso.datetime({ offset: true }),
    sourceDiscovery: NotionDiscoveryState,
    bindingDiscovery: NotionDiscoveryState,
    sources: z.array(NotionWorkspaceSource).max(1000),
    bindings: z.array(NotionWorkspaceBinding).max(100000),
  })
  .strict()
  .refine(
    (snapshot) =>
      new Set(snapshot.sources.map((source) => source.sourceId)).size === snapshot.sources.length,
    'Source identities must be unique',
  );
/** Read-only facts used to prepare an adoption proposal. */
export type NotionWorkspaceSnapshot = z.infer<typeof NotionWorkspaceSnapshot>;

const sourceSelection = z
  .object({
    entityType: NotionWorkspaceEntity,
    sourceIds: z.array(providerIdentifier).min(1).max(1000),
    primarySourceId: providerIdentifier.nullable(),
  })
  .strict()
  .refine(
    (selection) => new Set(selection.sourceIds).size === selection.sourceIds.length,
    'Selected sources must be unique',
  )
  .refine(
    (selection) =>
      selection.primarySourceId === null || selection.sourceIds.includes(selection.primarySourceId),
    'Primary source must be selected',
  );

/** Owner choices for a proposal. Approval and activation flags are intentionally not accepted. */
export const NotionWorkspacePolicy = z
  .object({
    revision: z.number().int().positive(),
    homePageId: providerIdentifier.nullable(),
    audience: z
      .object({ description: z.string().min(1).max(2000), reviewedBy: identifier })
      .strict()
      .nullable(),
    selections: z.array(sourceSelection).max(11),
    canonicalPages: z
      .array(
        z
          .object({
            entityType: NotionWorkspaceEntity,
            entityId: identifier,
            pageId: providerIdentifier,
          })
          .strict(),
      )
      .max(100000),
  })
  .strict()
  .refine(
    (policy) =>
      new Set(policy.selections.map((selection) => selection.entityType)).size ===
      policy.selections.length,
    'Choose each work kind once',
  )
  .refine(
    (policy) =>
      new Set(policy.canonicalPages.map((page) => `${page.entityType}:${page.entityId}`)).size ===
      policy.canonicalPages.length,
    'Choose one canonical page per entity',
  );
/** Planning choices that cannot activate a writer. */
export type NotionWorkspacePolicy = z.infer<typeof NotionWorkspacePolicy>;

/** Closed issue vocabulary keeps provider diagnostics out of review copy. */
export const NotionWorkspaceIssue = z
  .object({
    code: z.enum([
      'source_selection_required',
      'primary_source_required',
      'discovery_incomplete',
      'source_unavailable',
      'unknown_source',
      'incompatible_source',
      'binding_conflict',
      'canonical_page_required',
      'invalid_canonical_page',
      'audience_required',
      'home_required',
      'workspace_identity_required',
    ]),
    entityType: NotionWorkspaceEntity.optional(),
    entityId: identifier.optional(),
    sourceId: identifier.optional(),
  })
  .strict();
/** A blocking review choice or incomplete discovery result. */
export type NotionWorkspaceIssue = z.infer<typeof NotionWorkspaceIssue>;

/** Reviewable output; even a fully reviewable proposal has activation disabled. */
export const NotionAdoptionManifest = z
  .object({
    version: z.literal(1),
    organizationId: identifier,
    integrationId: identifier,
    workspaceId: identifier.nullable(),
    revision: z.number().int().positive(),
    fingerprint: z.string().regex(/^sha256:[a-f0-9]{64}$/),
    status: z.enum(['reviewable', 'needs_review']),
    activation: z.literal('disabled'),
    homePageId: identifier.nullable(),
    audience: NotionWorkspacePolicy.shape.audience,
    selections: z.array(sourceSelection),
    bindings: z.array(
      NotionWorkspaceBinding.extend({ role: z.enum(['canonical', 'alias', 'candidate']) }),
    ),
    proposedChanges: z.array(
      z
        .object({
          type: z.literal('adopt_source'),
          entityType: NotionWorkspaceEntity,
          sourceId: identifier,
          preserveExistingContent: z.literal(true),
        })
        .strict(),
    ),
    issues: z.array(NotionWorkspaceIssue),
  })
  .strict();
/** An adoption proposal containing no executable provider writes. */
export type NotionAdoptionManifest = z.infer<typeof NotionAdoptionManifest>;
