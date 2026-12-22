/**
 * `@docket/db` — identity schema island (data-model §3).
 *
 * @remarks
 * Hub (personal command center, 1:1 User) · Organization (the shared tenant +
 * context boundary) · Actor (the org-scoped identity for every "who", folding in
 * human membership via `user_id` + `role_id` and team identity via `team_id`) ·
 * Team · TeamMember · Invitation.
 *
 * All three actor kinds are assignable. A `team` actor is the 1:1 shadow of a Team, which is how a
 * team becomes nameable as an assignee, lead, or owner without any work table growing a second
 * foreign key. `actor_team_kind_check` makes "team actor without a team" and "non-team actor with
 * one" unrepresentable.
 *
 * `organization_id` leads every org-scoped index (tenant isolation). The
 * {@link auditColumns} helper supplies the common id/tenant/audit columns reused by
 * every org-scoped work entity. Cross-file FKs (to `user` in `./auth`, `role` in
 * `./crosscutting`) use drizzle's lazy `() => table.col` references, so the ESM
 * import cycle resolves at query time, not module-init time.
 */
import { sql } from 'drizzle-orm';
import type { WorkingWeekdays } from '@docket/work/work-template-blueprint';
import type { AccountExportScope } from '@docket/identity-access/account-contract';
import { defaultVocabularySkin, type VocabularySkin } from '@docket/work/vocabulary';
import type { AnyPgColumn } from 'drizzle-orm/pg-core';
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
  accountDeletionState,
  accountExportStatus,
  actorKind,
  actorStatus,
  estimationScale,
  invitationStatus,
  orgLifecycleState,
  teamMemberRole,
  visibility,
} from '../enums';
import { genId } from '../id';
import type { ApprovalRouting, HubPreferences, WorkflowState } from '../types';
import { defaultWorkflowStates } from '../types';
import { user } from './auth';
import { role } from './crosscutting';

/**
 * The common columns for every org-scoped entity: ULID id, tenant FK, creator,
 * timestamps, soft-delete. Spread into a `pgTable` column config:
 * `pgTable('x', { ...auditColumns(), ... })`.
 */
export function auditColumns() {
  return {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    createdBy: text('created_by').references(() => actor.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    archivedAt: timestamp('archived_at'),
  };
}

/** The personal command center (1:1 with a User); gathers the orgs the user belongs to. */
export const hub = pgTable(
  'hub',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    name: text('name'),
    preferences: jsonb('preferences').$type<HubPreferences>().notNull().default({}),
    /**
     * How far the person has read "what changed for you" (`/v1/hub/since`), across every device.
     * Only ever moves forward; null until they first read it, when Since covers the last day.
     */
    sinceSeenThrough: timestamp('since_seen_through', { withTimezone: true }),
    /**
     * Account end-of-life state. `pending_deletion` is a recoverable 14-day grace window
     * (mirrors the org lifecycle on the user/account layer); the account-deletion cron
     * sweep hard-deletes the user once {@link hub.deleteAfterAt} elapses.
     */
    deletionState: accountDeletionState('deletion_state').notNull().default('active'),
    /** When the user scheduled deletion (for "scheduled on …" display); null when active. */
    deletionRequestedAt: timestamp('deletion_requested_at'),
    /** The instant the grace window closes and the purge becomes eligible; null when active. */
    deleteAfterAt: timestamp('delete_after_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex('hub_user_id_uq').on(t.userId)],
);

/**
 * The asynchronous personal-data export queue (one row per requested export).
 *
 * @remarks
 * A request inserts a `pending` row; the export cron sweep generates a full cross-org
 * archive to blob storage, stamps `blobKey`/`readyAt`/`expiresAt`, and
 * advances it to `ready`. Cascade-deleted with the user, so a purged account leaves no
 * export rows behind.
 */
export const accountExport = pgTable(
  'account_export',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    status: accountExportStatus('status').notNull().default('pending'),
    /** The requested archive categories and workspace snapshot. Null means a pre-scope legacy job. */
    scope: jsonb('scope').$type<AccountExportScope>(),
    /** `manual` for a user request; `account_deletion` for the mandatory full archive. */
    origin: text('origin').notNull().default('manual'),
    blobKey: text('blob_key'),
    requestedAt: timestamp('requested_at').notNull().defaultNow(),
    readyAt: timestamp('ready_at'),
    expiresAt: timestamp('expires_at'),
    error: text('error'),
  },
  (t) => [
    index('account_export_user_idx').on(t.userId),
    index('account_export_status_idx').on(t.status),
  ],
);

/** The shared tenant + context boundary; `is_personal` orgs are an org-of-one. */
export const organization = pgTable(
  'organization',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    name: text('name').notNull(),
    slug: text('slug').notNull(),
    purpose: text('purpose'),
    avatar: text('avatar'),
    isPersonal: boolean('is_personal').notNull().default(false),
    /** True when operators may copy this workspace as the source for a demo. */
    demoSource: boolean('demo_source').notNull().default(false),
    vocabulary: jsonb('vocabulary')
      .$type<VocabularySkin>()
      .notNull()
      .default(defaultVocabularySkin),
    agentGuidance: text('agent_guidance'),
    workingWeekdays: integer('working_weekdays')
      .array()
      .$type<WorkingWeekdays>()
      .notNull()
      .default([1, 2, 3, 4, 5]),
    workTemplateAuthoring: text('work_template_authoring')
      .$type<'contributors' | 'admins'>()
      .notNull()
      .default('contributors'),
    approvalRouting: jsonb('approval_routing').$type<ApprovalRouting>(),
    /** Which open tasks `next_work` may hand to an agent that nobody delegated them to. */
    agentPickup: text('agent_pickup')
      .$type<'labeled' | 'unassigned'>()
      .notNull()
      .default('labeled'),
    initiativeMaxDepth: integer('initiative_max_depth').notNull().default(2),
    autoCompleteParentTasks: boolean('auto_complete_parent_tasks').notNull().default(true),
    estimationScale: estimationScale('estimation_scale').notNull().default('fibonacci'),
    fiscalYearStartMonth: integer('fiscal_year_start_month').notNull().default(0),
    lifecycleState: orgLifecycleState('lifecycle_state').notNull().default('trialing'),
    exportReadyAt: timestamp('export_ready_at'),
    /**
     * Blob key of the most recent work-layer export.
     *
     * @remarks
     * Stored rather than derived because the key carries a ULID the caller never sees. The export
     * used to live at `exports/<orgId>/<timestamp>.json` and the API handed back the object store's
     * own URL, which made a full dump of the org readable forever by anyone who obtained the link
     * and guessable by anyone who knew the org id and roughly when it ran. The key is now
     * unguessable and the bytes are served only through the authenticated `GET /billing/export/file`
     * route, so this column is the only way to find the object.
     */
    exportBlobKey: text('export_blob_key'),
    deleteAfterAt: timestamp('delete_after_at'),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    archivedAt: timestamp('archived_at'),
  },
  (t) => [
    uniqueIndex('organization_slug_uq').on(t.slug),
    check(
      'organization_working_weekdays_valid',
      sql`cardinality(${t.workingWeekdays}) between 1 and 7 and ${t.workingWeekdays} <@ ARRAY[1,2,3,4,5,6,7] and ${t.workingWeekdays} = docket_sorted_weekdays(${t.workingWeekdays})`,
    ),
    check(
      'organization_work_template_authoring_valid',
      sql`${t.workTemplateAuthoring} in ('contributors', 'admins')`,
    ),
    check('organization_agent_pickup_valid', sql`${t.agentPickup} in ('labeled', 'unassigned')`),
    index('organization_lifecycle_idx').on(t.lifecycleState),
    check('organization_initiative_max_depth_check', sql`${t.initiativeMaxDepth} between 1 and 5`),
    check(
      'organization_fiscal_year_start_month_check',
      sql`${t.fiscalYearStartMonth} >= 0 and ${t.fiscalYearStartMonth} <= 11`,
    ),
    // Mirrors `PublicSlug` (`domain packages`): the slug is now always a workspace's default brief
    // address too, unless a custom domain is set, so it takes the same public-path-segment shape
    // — lowercase alphanumerics, single-hyphen separated, capped at 64 characters. Reserved-word
    // screening lives in application code (`RESERVED_PUBLIC_SLUGS`), not here — a CHECK constraint
    // can't cheaply express "not one of 40 literal strings" as cleanly as a Zod `.refine` can, and
    // the list changes over time in a way a migration shouldn't have to chase.
    check(
      'organization_slug_format_check',
      sql`${t.slug} ~ '^[a-z0-9]+(-[a-z0-9]+)*$' and length(${t.slug}) <= 64`,
    ),
  ],
);

/** The org-scoped identity for every "who"; human Actors fold in membership (user_id + role_id). */
export const actor = pgTable(
  'actor',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    kind: actorKind('kind').notNull(),
    displayName: text('display_name').notNull(),
    /**
     * The person's job title within the organization ("Event Coordinator"), or null.
     *
     * @remarks
     * Org-level and distinct from {@link teamMember.role}: a title says what someone *is* here, a
     * team role says what they are *on that team*. Free text because job titles are not a closed
     * set anyone can enumerate in advance, and because a volunteer's title is often the only place
     * their standing in the organization is recorded at all.
     */
    title: text('title'),
    /**
     * The organization or group the person is with outside this workspace ("Acme Catering"), or
     * null.
     *
     * @remarks
     * Workspace-owned address-book data like {@link actor.title}. It matters most for people who
     * never sign in — a vendor contact or a volunteer from a partner group — where it is often how
     * the workspace tells two people with the same name apart.
     */
    affiliation: text('affiliation'),
    avatar: text('avatar'),
    status: actorStatus('status').notNull().default('active'),
    userId: text('user_id').references(() => user.id, { onDelete: 'cascade' }),
    roleId: text('role_id').references(() => role.id, { onDelete: 'set null' }),
    /**
     * The team this actor *is*, for `kind = 'team'` actors only.
     *
     * @remarks
     * Not "the team this actor belongs to" — membership is {@link teamMember}. This is the 1:1
     * shadow that makes a team nameable everywhere an actor is nameable, so `task.assignee_id`,
     * `project.lead_id`, `initiative.owner_id` and `program.owner_id` can all point at a team with
     * no new columns. The check constraint below makes the XOR unrepresentable rather than merely
     * discouraged.
     */
    teamId: text('team_id').references((): AnyPgColumn => team.id, { onDelete: 'cascade' }),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    archivedAt: timestamp('archived_at'),
  },
  (t) => [
    index('actor_org_idx').on(t.organizationId),
    uniqueIndex('schedule_actor_identity_unique').on(t.id, t.organizationId),
    uniqueIndex('actor_org_user_uq')
      .on(t.organizationId, t.userId)
      .where(sql`${t.userId} is not null`),
    // One actor per team, and no team actor without a team: the two halves of the 1:1.
    uniqueIndex('actor_team_uq')
      .on(t.teamId)
      .where(sql`${t.teamId} is not null`),
    check('actor_team_kind_check', sql`(${t.kind} = 'team') = (${t.teamId} is not null)`),
  ],
);

/** A within-org unit owning workflow states, Cycles, and Triage. */
export const team = pgTable(
  'team',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    name: text('name').notNull(),
    key: text('key').notNull(),
    description: text('description'),
    summary: text('summary'),
    workflowStates: jsonb('workflow_states')
      .$type<WorkflowState[]>()
      .notNull()
      .default([...defaultWorkflowStates]),
    triageEnabled: boolean('triage_enabled').notNull().default(true),
    /** Number of calendar days in one native cycle. */
    cycleCadenceDays: integer('cycle_cadence_days').notNull().default(7),
    /** Calendar date from which this team's native cycle boundaries advance. */
    cycleCadenceAnchor: date('cycle_cadence_anchor', { mode: 'string' })
      .notNull()
      .default('2024-01-01'),
    /** Optimistic concurrency token for cadence changes. */
    cycleCadenceRevision: integer('cycle_cadence_revision').notNull().default(1),
    agentGuidance: text('agent_guidance'),
    approvalRouting: jsonb('approval_routing').$type<ApprovalRouting>(),
    visibility: visibility('visibility').notNull().default('public'),
    ancestorPath: text('ancestor_path')
      .array()
      .notNull()
      .default(sql`'{}'`),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    updatedAt: timestamp('updated_at')
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
    archivedAt: timestamp('archived_at'),
  },
  (t) => [
    index('team_org_idx').on(t.organizationId),
    uniqueIndex('team_org_key_uq').on(t.organizationId, t.key),
    uniqueIndex('team_id_org_unique').on(t.id, t.organizationId),
    index('team_ancestor_path_gin').using('gin', t.ancestorPath),
  ],
);

/** The team↔actor membership join (retains org_id; no audit columns). */
export const teamMember = pgTable(
  'team_member',
  {
    teamId: text('team_id')
      .notNull()
      .references(() => team.id, { onDelete: 'cascade' }),
    actorId: text('actor_id')
      .notNull()
      .references(() => actor.id, { onDelete: 'cascade' }),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    /**
     * This member's standing on this team. Defaults to `member`.
     *
     * @remarks
     * Deliberately not a capability. Permissions resolve through `grant`, so promoting someone to
     * `manager` here labels who runs the team without silently widening what they can do — the two
     * would drift, and a role that quietly grants power is the kind of thing nobody audits.
     */
    role: teamMemberRole('role').notNull().default('member'),
  },
  (t) => [
    primaryKey({ columns: [t.teamId, t.actorId] }),
    index('team_member_actor_idx').on(t.actorId),
  ],
);

/** A pending/accepted org invitation (hand-built, not the Better Auth plugin table). */
export const invitation = pgTable(
  'invitation',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    email: text('email').notNull(),
    roleId: text('role_id')
      .notNull()
      .references(() => role.id, { onDelete: 'restrict' }),
    /** Existing accountless person to attach on acceptance; null creates a new person. */
    personActorId: text('person_actor_id').references(() => actor.id, { onDelete: 'restrict' }),
    asGuest: boolean('as_guest').notNull().default(false),
    token: text('token').notNull(),
    status: invitationStatus('status').notNull().default('pending'),
    invitedBy: text('invited_by').references(() => actor.id, { onDelete: 'set null' }),
    expiresAt: timestamp('expires_at').notNull(),
    createdAt: timestamp('created_at').notNull().defaultNow(),
    acceptedAt: timestamp('accepted_at'),
  },
  (t) => [
    uniqueIndex('invitation_token_uq').on(t.token),
    uniqueIndex('invitation_org_email_pending_uq')
      .on(t.organizationId, t.email)
      .where(sql`${t.status} = 'pending'`),
    index('invitation_org_idx').on(t.organizationId),
  ],
);
