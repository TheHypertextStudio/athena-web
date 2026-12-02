/**
 * `@docket/db` — crosscutting permissions, entity display, daily-plan, and saved-view tables.
 *
 * @remarks
 * Extracted from `schema/crosscutting.ts`: holds org-level role/grant RBAC tables, entity
 * display metadata, Hub daily-plan entries, and shareable/default work views.
 */
import { sql } from 'drizzle-orm';
import {
  ENTITY_DISPLAY_COLOR_KEYS,
  ENTITY_DISPLAY_ICON_KEYS,
  ENTITY_DISPLAY_SUBJECT_TYPES,
  type EntityDisplayColorKey,
  type EntityDisplayGlyph,
  type EntityDisplayIconKey,
  type EntityDisplaySubjectType,
} from '@docket/work/entity-display-contract';
import { type FractionalRank, type WorkViewContext } from '@docket/work/work-view-contract';
import {
  type OrganizationWorkViewDefault,
  type SavedWorkViewOut,
} from '@docket/work/saved-view-contract';
import {
  boolean,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import {
  dailyPlanItemStatus,
  grantCapability,
  grantEffect,
  grantSubjectKind,
  resourceKind,
  viewScope,
  visibility,
} from '../../enums';
import { genId } from '../../id';
import type { GrantCapability, ViewFilter, ViewGrouping, ViewSort } from '../../types';
import { notBlank } from '../constraints';
import { actor, auditColumns, hub, organization, team } from '../identity';

const entityDisplayIconKeyList = sql.raw(
  ENTITY_DISPLAY_ICON_KEYS.map((key) => `'${key}'`).join(', '),
);

const entityDisplayColorKeyList = sql.raw(
  ENTITY_DISPLAY_COLOR_KEYS.map((key) => `'${key}'`).join(', '),
);

const entityDisplaySubjectTypeList = sql.raw(
  ENTITY_DISPLAY_SUBJECT_TYPES.map((key) => `'${key}'`).join(', '),
);

const defaultTaskViewDefinition: SavedWorkViewOut['definition'] = {
  version: 2,
  target: 'task',
  filter: null,
  arrangement: { groupBy: null, subGroupBy: null, orderBy: [] },
  presentation: {
    layout: 'list',
    properties: ['status', 'priority', 'assignee', 'dueDate'],
    density: 'comfortable',
    showEmptyGroups: false,
  },
};

/** A named org-level capability bundle (Owner/Admin/Member/Guest defaults + custom). */
export const role = pgTable(
  'role',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    key: text('key').notNull(),
    name: text('name').notNull(),
    isSystem: boolean('is_system').notNull().default(false),
    capabilities: jsonb('capabilities').$type<GrantCapability[]>().notNull().default([]),
    baseCapability: grantCapability('base_capability'),
    defaultVisibility: visibility('default_visibility').notNull().default('public'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('role_org_key_uq').on(t.organizationId, t.key),
    uniqueIndex('role_org_name_uq').on(t.organizationId, t.name),
  ],
);

/** A capability grant cascading down containment; the single canonical grant shape. */
export const grant = pgTable(
  'grant',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    subjectKind: grantSubjectKind('subject_kind').notNull(),
    subjectId: text('subject_id').notNull(),
    resourceKind: resourceKind('resource_kind').notNull(),
    resourceId: text('resource_id').notNull(),
    capabilities: jsonb('capabilities').$type<GrantCapability[]>().notNull(),
    effect: grantEffect('effect').notNull().default('allow'),
    cascades: boolean('cascades').notNull().default(true),
    visibilityOverride: visibility('visibility_override'),
    expiresAt: timestamp('expires_at'),
    visibility: visibility('visibility').notNull().default('public'),
    createdBy: text('created_by').references(() => actor.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
  },
  (t) => [
    index('grant_org_idx').on(t.organizationId),
    index('grant_subject_idx').on(t.subjectKind, t.subjectId),
    index('grant_resource_idx').on(t.resourceKind, t.resourceId),
    uniqueIndex('grant_subject_resource_effect_uq').on(
      t.organizationId,
      t.subjectKind,
      t.subjectId,
      t.resourceKind,
      t.resourceId,
      t.effect,
    ),
  ],
);

/** Optional presentation metadata for supported work entities, kept outside core work records. */
export const entityDisplay = pgTable(
  'entity_display',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    subjectType: text('subject_type').$type<EntityDisplaySubjectType>().notNull(),
    subjectId: text('subject_id').notNull(),
    iconKey: text('icon_key').$type<EntityDisplayIconKey>().notNull(),
    /** Canonical glyph kind. Null only exists during the compatibility migration window. */
    glyphKind: text('glyph_kind').$type<EntityDisplayGlyph['kind']>(),
    /** Canonical Material ligature name or fully qualified emoji hexcode. */
    glyphValue: text('glyph_value'),
    colorKey: text('color_key').$type<EntityDisplayColorKey>().notNull(),
    customColor: text('custom_color'),
    /**
     * A managed public URL for an uploaded cover image, or null to draw the generated one.
     *
     * @remarks
     * Null is the normal state, not a gap: a cover is derived from `icon_key` + `color_key`
     * whenever this is unset, so a workspace that has never uploaded anything still renders a
     * composed grid rather than a wall of blank rectangles. This column only records the override.
     */
    coverImage: text('cover_image'),
    createdBy: text('created_by').references(() => actor.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('entity_display_subject_uq').on(t.organizationId, t.subjectType, t.subjectId),
    check(
      'entity_display_subject_type_check',
      sql`${t.subjectType} in (${entityDisplaySubjectTypeList})`,
    ),
    check('entity_display_icon_key_check', sql`${t.iconKey} in (${entityDisplayIconKeyList})`),
    check(
      'entity_display_glyph_pair_check',
      sql`(${t.glyphKind} is null and ${t.glyphValue} is null) or (${t.glyphKind} is not null and ${t.glyphValue} is not null)`,
    ),
    check(
      'entity_display_glyph_shape_check',
      sql`${t.glyphKind} is null or (${t.glyphKind} = 'symbol' and ${t.glyphValue} ~ '^[a-z0-9]+(_[a-z0-9]+)*$') or (${t.glyphKind} = 'emoji' and ${t.glyphValue} ~ '^[0-9A-F]{2,6}(-[0-9A-F]{2,6})*$')`,
    ),
    check('entity_display_color_key_check', sql`${t.colorKey} in (${entityDisplayColorKeyList})`),
    check(
      'entity_display_custom_color_check',
      sql`${t.customColor} is null or ${t.customColor} ~ '^#[0-9a-f]{6}$'`,
    ),
  ],
);

/** A Hub-scoped personal daily-plan entry referencing a Task in any of the user's orgs. */
export const dailyPlanItem = pgTable(
  'daily_plan_item',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    hubId: text('hub_id')
      .notNull()
      .references(() => hub.id, { onDelete: 'cascade' }),
    refOrganizationId: text('ref_organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    refTaskId: text('ref_task_id').notNull(),
    date: date('date').notNull(),
    sort: integer('sort').notNull().default(0),
    status: dailyPlanItemStatus('status').notNull().default('planned'),
    timeboxStartsAt: timestamp('timebox_starts_at'),
    timeboxEndsAt: timestamp('timebox_ends_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [index('daily_plan_item_hub_date_idx').on(t.hubId, t.date)],
);

/** A shareable, permission-filtered saved view (list/board config). */
export const savedView = pgTable(
  'saved_view',
  {
    ...auditColumns(),
    name: text('name').notNull(),
    scope: viewScope('scope').notNull().default('personal'),
    ownerActorId: text('owner_actor_id').references(() => actor.id, { onDelete: 'set null' }),
    teamId: text('team_id').references(() => team.id, { onDelete: 'cascade' }),
    target: text('target').$type<SavedWorkViewOut['target']>().notNull().default('task'),
    context: jsonb('context').$type<WorkViewContext>().notNull().default({ kind: 'organization' }),
    position: text('position')
      .$type<FractionalRank>()
      .notNull()
      .default('a0' as FractionalRank),
    schemaVersion: integer('schema_version').notNull().default(2),
    definition: jsonb('definition')
      .$type<SavedWorkViewOut['definition']>()
      .notNull()
      .default(defaultTaskViewDefinition),
    filters: jsonb('filters').$type<ViewFilter[]>().notNull().default([]),
    grouping: jsonb('grouping').$type<ViewGrouping>(),
    sort: jsonb('sort').$type<ViewSort[]>().notNull().default([]),
  },
  (t) => [
    index('saved_view_org_idx').on(t.organizationId),
    index('saved_view_org_target_position_idx').on(t.organizationId, t.target, t.position),
    check(
      'saved_view_target_check',
      sql`${t.target} in ('task', 'project', 'program', 'initiative')`,
    ),
    check('saved_view_schema_version_check', sql`${t.schemaVersion} = 2`),
    notBlank('saved_view_position_not_blank', t.position),
  ],
);

/** The workspace-owned default definition for one planning level. */
export const organizationWorkViewDefault = pgTable(
  'organization_work_view_default',
  {
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    target: text('target').$type<OrganizationWorkViewDefault['target']>().notNull(),
    definition: jsonb('definition').$type<OrganizationWorkViewDefault['definition']>().notNull(),
    updatedBy: text('updated_by')
      .notNull()
      .references(() => actor.id, { onDelete: 'restrict' }),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    primaryKey({ columns: [t.organizationId, t.target] }),
    check(
      'organization_work_view_default_target_check',
      sql`${t.target} in ('task', 'project', 'program', 'initiative')`,
    ),
  ],
);
