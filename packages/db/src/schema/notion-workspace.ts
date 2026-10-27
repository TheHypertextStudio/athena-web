/** Adoption-review identities and durable metadata, separate from domain work and sync activation. */
import type {
  NotionAdoptionManifest,
  NotionWorkspacePolicy,
  NotionWorkspaceSnapshot,
} from '@docket/connections/notion/workspace/contract';
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  foreignKey,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { integration } from './crosscutting';
import { organization } from './identity';

/** One integration's read-only adoption review; creating it never enables a provider writer. */
export const notionWorkspace = pgTable(
  'notion_workspace',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id').notNull(),
    providerWorkspaceId: text('provider_workspace_id'),
    homePageId: text('home_page_id'),
    state: text('state').notNull().default('review'),
    revision: integer('revision').notNull().default(1),
    policy: jsonb('policy').$type<NotionWorkspacePolicy>(),
    snapshot: jsonb('snapshot').$type<NotionWorkspaceSnapshot>(),
    manifest: jsonb('manifest').$type<NotionAdoptionManifest>(),
    fingerprint: text('fingerprint'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (table) => [
    uniqueIndex('notion_workspace_integration_uq').on(table.integrationId),
    foreignKey({
      columns: [table.integrationId, table.organizationId],
      foreignColumns: [integration.id, integration.organizationId],
      name: 'notion_workspace_integration_org_fk',
    }).onDelete('cascade'),
    check('notion_workspace_revision_positive', sql`${table.revision} > 0`),
    check(
      'notion_workspace_state_check',
      sql`${table.state} in ('discovery', 'review', 'provisioning', 'active', 'attention', 'paused')`,
    ),
  ],
);

/** Selected or candidate sources retain provider identity, not a title-based classification. */
export const notionWorkspaceSource = pgTable(
  'notion_workspace_source',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => notionWorkspace.id, { onDelete: 'cascade' }),
    entityType: text('entity_type').notNull(),
    externalDataSourceId: text('external_data_source_id').notNull(),
    externalDatabaseId: text('external_database_id'),
    isPrimary: boolean('is_primary').notNull().default(false),
    fieldMap: jsonb('field_map').$type<Record<string, string>>().notNull().default({}),
    legacyBindingId: text('legacy_binding_id'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notion_workspace_source_provider_uq').on(
      table.workspaceId,
      table.externalDataSourceId,
    ),
    uniqueIndex('notion_workspace_source_scope_uq').on(
      table.workspaceId,
      table.id,
      table.entityType,
    ),
    uniqueIndex('notion_workspace_source_primary_uq')
      .on(table.workspaceId, table.entityType)
      .where(sql`${table.isPrimary}`),
  ],
);

/** Proven entity/page identity, including preserved aliases that have no automatic ingestion writer. */
export const notionWorkspaceRecord = pgTable(
  'notion_workspace_record',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => notionWorkspace.id, { onDelete: 'cascade' }),
    sourceBindingId: text('source_binding_id').notNull(),
    entityType: text('entity_type').notNull(),
    entityId: text('entity_id').notNull(),
    externalPageId: text('external_page_id').notNull(),
    role: text('role').notNull().default('candidate'),
    fieldAnchors: jsonb('field_anchors').$type<Record<string, string>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notion_workspace_record_page_uq').on(table.workspaceId, table.externalPageId),
    uniqueIndex('notion_workspace_record_scope_uq').on(table.workspaceId, table.id),
    uniqueIndex('notion_workspace_record_canonical_uq')
      .on(table.workspaceId, table.entityType, table.entityId)
      .where(sql`${table.role} = 'canonical'`),
    foreignKey({
      columns: [table.workspaceId, table.sourceBindingId, table.entityType],
      foreignColumns: [
        notionWorkspaceSource.workspaceId,
        notionWorkspaceSource.id,
        notionWorkspaceSource.entityType,
      ],
      name: 'notion_workspace_record_source_fk',
    }).onDelete('cascade'),
    check(
      'notion_workspace_record_role_check',
      sql`${table.role} in ('canonical', 'alias', 'candidate')`,
    ),
  ],
);

/** Owned presentation identity; author content remains outside these metadata rows. */
export const notionWorkspaceObject = pgTable(
  'notion_workspace_object',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => notionWorkspace.id, { onDelete: 'cascade' }),
    recordBindingId: text('record_binding_id'),
    objectKey: text('object_key').notNull(),
    kind: text('kind').notNull(),
    externalId: text('external_id'),
    configuration: jsonb('configuration').$type<Record<string, unknown>>().notNull().default({}),
    userOverrides: jsonb('user_overrides').$type<Record<string, unknown>>().notNull().default({}),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notion_workspace_object_key_uq').on(table.workspaceId, table.objectKey),
    foreignKey({
      columns: [table.workspaceId, table.recordBindingId],
      foreignColumns: [notionWorkspaceRecord.workspaceId, notionWorkspaceRecord.id],
      name: 'notion_workspace_object_record_fk',
    }).onDelete('cascade'),
    check(
      'notion_workspace_object_kind_check',
      sql`${table.kind} in ('section', 'block', 'container', 'view')`,
    ),
  ],
);

/** Future authorized operations can retain exact intent identity; this slice never executes them. */
export const notionWorkspaceOperation = pgTable(
  'notion_workspace_operation',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    workspaceId: text('workspace_id')
      .notNull()
      .references(() => notionWorkspace.id, { onDelete: 'cascade' }),
    operationKey: text('operation_key').notNull(),
    fingerprint: text('fingerprint').notNull(),
    expectedRevision: integer('expected_revision').notNull(),
    state: text('state').notNull().default('needs_review'),
    intent: jsonb('intent').$type<Record<string, unknown>>().notNull(),
    providerResult: jsonb('provider_result').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex('notion_workspace_operation_key_uq').on(table.workspaceId, table.operationKey),
    check('notion_workspace_operation_revision_positive', sql`${table.expectedRevision} > 0`),
    check(
      'notion_workspace_operation_state_check',
      sql`${table.state} in ('needs_review', 'pending', 'applied', 'failed')`,
    ),
  ],
);
