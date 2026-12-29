/**
 * `@docket/db` — Slack integration state tables.
 *
 * @remarks
 * Durable metadata for the unified dual-grant Slack app:
 * - `slack_channel_binding` — maps a Slack channel to one Docket Project, Initiative, Program, or
 *   Team, owning capture defaults, Anchor Card broadcast policy, and the living Canvas pointer.
 * - `slack_anchor_card` — tracks one in-place Live Anchor Card posted per captured Task/message
 *   so edits debounce and update via `chat.update` rather than flooding the channel.
 * - `slack_bound_thread` — records opt-in bidirectional thread bindings on high-stakes Tasks.
 * - `slack_presence_state` — tracks outward Focus/Work Schedule presence sync state and privacy
 *   limits per `(user_id, team_id)`.
 */
import { sql } from 'drizzle-orm';
import {
  boolean,
  check,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from 'drizzle-orm/pg-core';

import { genId } from '../id';
import { user } from './auth';
import { integration } from './crosscutting';
import { actor, organization } from './identity';
import { task } from './work';

/** Allowed Docket object kinds a Slack channel may be bound to. */
export type SlackBindingTargetKind = 'project' | 'initiative' | 'program' | 'team';

/** Allowed Anchor Card broadcast modes on a channel binding. */
export type SlackBroadcastMode = 'contextual' | 'always_broadcast' | 'always_thread';

/** Allowed inbound reply sync modes on an opt-in bound thread. */
export type SlackBoundThreadMode = 'explicit_only' | 'mirror_all_replies';

/** Allowed Focus status detail levels (shared by user preference and org ceiling). */
export type SlackPresencePrivacyLevel = 'generic' | 'project' | 'task';

/** Org-scoped binding between a Slack channel and one Docket work object. */
export const slackChannelBinding = pgTable(
  'slack_channel_binding',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    teamId: text('team_id').notNull(),
    channelId: text('channel_id').notNull(),
    channelName: text('channel_name').notNull(),
    targetKind: text('target_kind').$type<SlackBindingTargetKind>().notNull(),
    targetId: text('target_id').notNull(),
    broadcastMode: text('broadcast_mode')
      .$type<SlackBroadcastMode>()
      .notNull()
      .default('contextual'),
    canvasId: text('canvas_id'),
    canvasEnabled: boolean('canvas_enabled').notNull().default(false),
    createdBy: text('created_by').references(() => actor.id, { onDelete: 'set null' }),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('slack_channel_binding_org_team_channel_uq').on(
      t.organizationId,
      t.teamId,
      t.channelId,
    ),
    index('slack_channel_binding_org_target_idx').on(t.organizationId, t.targetKind, t.targetId),
    index('slack_channel_binding_integration_idx').on(t.integrationId),
    check(
      'slack_channel_binding_target_kind_check',
      sql`${t.targetKind} IN ('project', 'initiative', 'program', 'team')`,
    ),
    check(
      'slack_channel_binding_broadcast_mode_check',
      sql`${t.broadcastMode} IN ('contextual', 'always_broadcast', 'always_thread')`,
    ),
  ],
);

/** In-place Live Anchor Card linking a captured Slack message to a Docket Task. */
export const slackAnchorCard = pgTable(
  'slack_anchor_card',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    teamId: text('team_id').notNull(),
    channelId: text('channel_id').notNull(),
    sourceMessageTs: text('source_message_ts').notNull(),
    anchorMessageTs: text('anchor_message_ts').notNull(),
    isBroadcast: boolean('is_broadcast').notNull().default(false),
    lastSyncedAt: timestamp('last_synced_at', { withTimezone: true }),
    pendingSyncAt: timestamp('pending_sync_at', { withTimezone: true }),
    lastStateHash: text('last_state_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('slack_anchor_card_org_task_msg_uq').on(
      t.organizationId,
      t.taskId,
      t.teamId,
      t.channelId,
      t.sourceMessageTs,
    ),
    index('slack_anchor_card_task_idx').on(t.taskId),
    index('slack_anchor_card_channel_broadcast_idx').on(
      t.teamId,
      t.channelId,
      t.isBroadcast,
      t.createdAt,
    ),
    index('slack_anchor_card_pending_sync_idx')
      .on(t.pendingSyncAt)
      .where(sql`${t.pendingSyncAt} is not null`),
    index('slack_anchor_card_integration_idx').on(t.integrationId),
  ],
);

/** Opt-in bidirectional binding between a Slack thread and a Docket Task. */
export const slackBoundThread = pgTable(
  'slack_bound_thread',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    taskId: text('task_id')
      .notNull()
      .references(() => task.id, { onDelete: 'cascade' }),
    teamId: text('team_id').notNull(),
    channelId: text('channel_id').notNull(),
    threadTs: text('thread_ts').notNull(),
    mode: text('mode').$type<SlackBoundThreadMode>().notNull().default('explicit_only'),
    enabledBy: text('enabled_by').references(() => actor.id, { onDelete: 'set null' }),
    isSlackConnect: boolean('is_slack_connect').notNull().default(false),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('slack_bound_thread_org_task_thread_uq').on(
      t.organizationId,
      t.taskId,
      t.teamId,
      t.channelId,
      t.threadTs,
    ),
    index('slack_bound_thread_channel_thread_idx').on(t.teamId, t.channelId, t.threadTs),
    index('slack_bound_thread_task_idx').on(t.taskId),
    index('slack_bound_thread_integration_idx').on(t.integrationId),
    check(
      'slack_bound_thread_mode_check',
      sql`${t.mode} IN ('explicit_only', 'mirror_all_replies')`,
    ),
  ],
);

/** Outward Focus and Work Schedule presence state per Docket user and Slack workspace. */
export const slackPresenceState = pgTable(
  'slack_presence_state',
  {
    id: text('id').primaryKey().$defaultFn(genId),
    organizationId: text('organization_id')
      .notNull()
      .references(() => organization.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    integrationId: text('integration_id')
      .notNull()
      .references(() => integration.id, { onDelete: 'cascade' }),
    teamId: text('team_id').notNull(),
    slackUserId: text('slack_user_id').notNull(),
    privacyLevel: text('privacy_level')
      .$type<SlackPresencePrivacyLevel>()
      .notNull()
      .default('project'),
    orgCeiling: text('org_ceiling').$type<SlackPresencePrivacyLevel>().notNull().default('task'),
    allowPersonalTitles: boolean('allow_personal_titles').notNull().default(false),
    activeSource: text('active_source'),
    activeStatusText: text('active_status_text'),
    activeStatusEmoji: text('active_status_emoji'),
    statusExpiration: integer('status_expiration'),
    dndActive: boolean('dnd_active').notNull().default(false),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    uniqueIndex('slack_presence_state_user_team_uq').on(t.userId, t.teamId),
    index('slack_presence_state_org_idx').on(t.organizationId),
    index('slack_presence_state_integration_idx').on(t.integrationId),
    check(
      'slack_presence_state_privacy_level_check',
      sql`${t.privacyLevel} IN ('generic', 'project', 'task')`,
    ),
    check(
      'slack_presence_state_org_ceiling_check',
      sql`${t.orgCeiling} IN ('generic', 'project', 'task')`,
    ),
  ],
);
