-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Additive schema for the unified dual-grant Slack integration: new enum values and tables for
-- channel bindings, in-place Live Anchor Cards, opt-in bound threads, and presence sync state.
ALTER TYPE "public"."attachment_kind"
ADD VALUE IF NOT EXISTS 'slack_thread';

--> statement-breakpoint
ALTER TYPE "public"."notification_channel"
ADD VALUE IF NOT EXISTS 'slack';

--> statement-breakpoint
ALTER TYPE "public"."contact_point_type"
ADD VALUE IF NOT EXISTS 'slack_dm';

--> statement-breakpoint
CREATE TABLE "public"."slack_channel_binding" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "integration_id" text NOT NULL,
  "team_id" text NOT NULL,
  "channel_id" text NOT NULL,
  "channel_name" text NOT NULL,
  "target_kind" text NOT NULL,
  "target_id" text NOT NULL,
  "broadcast_mode" text DEFAULT 'contextual' NOT NULL,
  "canvas_id" text,
  "canvas_enabled" boolean DEFAULT false NOT NULL,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "slack_channel_binding_target_kind_check" CHECK (
    "target_kind" IN ('project', 'initiative', 'program', 'team')
  ),
  CONSTRAINT "slack_channel_binding_broadcast_mode_check" CHECK (
    "broadcast_mode" IN ('contextual', 'always_broadcast', 'always_thread')
  )
);

--> statement-breakpoint
ALTER TABLE "public"."slack_channel_binding"
ADD CONSTRAINT "slack_channel_binding_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_channel_binding"
ADD CONSTRAINT "slack_channel_binding_integration_id_integration_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integration" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_channel_binding"
ADD CONSTRAINT "slack_channel_binding_created_by_actor_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."actor" ("id") ON DELETE set null ON UPDATE no action;

--> statement-breakpoint
CREATE UNIQUE INDEX "slack_channel_binding_org_team_channel_uq" ON "public"."slack_channel_binding" USING btree ("organization_id", "team_id", "channel_id");

--> statement-breakpoint
CREATE INDEX "slack_channel_binding_org_target_idx" ON "public"."slack_channel_binding" USING btree ("organization_id", "target_kind", "target_id");

--> statement-breakpoint
CREATE INDEX "slack_channel_binding_integration_idx" ON "public"."slack_channel_binding" USING btree ("integration_id");

--> statement-breakpoint
CREATE TABLE "public"."slack_anchor_card" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "integration_id" text NOT NULL,
  "task_id" text NOT NULL,
  "team_id" text NOT NULL,
  "channel_id" text NOT NULL,
  "source_message_ts" text NOT NULL,
  "anchor_message_ts" text NOT NULL,
  "is_broadcast" boolean DEFAULT false NOT NULL,
  "last_synced_at" timestamp with time zone,
  "pending_sync_at" timestamp with time zone,
  "last_state_hash" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
ALTER TABLE "public"."slack_anchor_card"
ADD CONSTRAINT "slack_anchor_card_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_anchor_card"
ADD CONSTRAINT "slack_anchor_card_integration_id_integration_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integration" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_anchor_card"
ADD CONSTRAINT "slack_anchor_card_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
CREATE UNIQUE INDEX "slack_anchor_card_org_task_msg_uq" ON "public"."slack_anchor_card" USING btree (
  "organization_id",
  "task_id",
  "team_id",
  "channel_id",
  "source_message_ts"
);

--> statement-breakpoint
CREATE INDEX "slack_anchor_card_task_idx" ON "public"."slack_anchor_card" USING btree ("task_id");

--> statement-breakpoint
CREATE INDEX "slack_anchor_card_channel_broadcast_idx" ON "public"."slack_anchor_card" USING btree (
  "team_id",
  "channel_id",
  "is_broadcast",
  "created_at"
);

--> statement-breakpoint
CREATE INDEX "slack_anchor_card_pending_sync_idx" ON "public"."slack_anchor_card" USING btree ("pending_sync_at")
WHERE
  "pending_sync_at" is not null;

--> statement-breakpoint
CREATE INDEX "slack_anchor_card_integration_idx" ON "public"."slack_anchor_card" USING btree ("integration_id");

--> statement-breakpoint
CREATE TABLE "public"."slack_bound_thread" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "integration_id" text NOT NULL,
  "task_id" text NOT NULL,
  "team_id" text NOT NULL,
  "channel_id" text NOT NULL,
  "thread_ts" text NOT NULL,
  "mode" text DEFAULT 'explicit_only' NOT NULL,
  "enabled_by" text,
  "is_slack_connect" boolean DEFAULT false NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "slack_bound_thread_mode_check" CHECK ("mode" IN ('explicit_only', 'mirror_all_replies'))
);

--> statement-breakpoint
ALTER TABLE "public"."slack_bound_thread"
ADD CONSTRAINT "slack_bound_thread_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_bound_thread"
ADD CONSTRAINT "slack_bound_thread_integration_id_integration_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integration" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_bound_thread"
ADD CONSTRAINT "slack_bound_thread_task_id_task_id_fk" FOREIGN KEY ("task_id") REFERENCES "public"."task" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_bound_thread"
ADD CONSTRAINT "slack_bound_thread_enabled_by_actor_id_fk" FOREIGN KEY ("enabled_by") REFERENCES "public"."actor" ("id") ON DELETE set null ON UPDATE no action;

--> statement-breakpoint
CREATE UNIQUE INDEX "slack_bound_thread_org_task_thread_uq" ON "public"."slack_bound_thread" USING btree (
  "organization_id",
  "task_id",
  "team_id",
  "channel_id",
  "thread_ts"
);

--> statement-breakpoint
CREATE INDEX "slack_bound_thread_channel_thread_idx" ON "public"."slack_bound_thread" USING btree ("team_id", "channel_id", "thread_ts");

--> statement-breakpoint
CREATE INDEX "slack_bound_thread_task_idx" ON "public"."slack_bound_thread" USING btree ("task_id");

--> statement-breakpoint
CREATE INDEX "slack_bound_thread_integration_idx" ON "public"."slack_bound_thread" USING btree ("integration_id");

--> statement-breakpoint
CREATE TABLE "public"."slack_presence_state" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "user_id" text NOT NULL,
  "integration_id" text NOT NULL,
  "team_id" text NOT NULL,
  "slack_user_id" text NOT NULL,
  "privacy_level" text DEFAULT 'project' NOT NULL,
  "org_ceiling" text DEFAULT 'task' NOT NULL,
  "allow_personal_titles" boolean DEFAULT false NOT NULL,
  "active_source" text,
  "active_status_text" text,
  "active_status_emoji" text,
  "status_expiration" integer,
  "dnd_active" boolean DEFAULT false NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "slack_presence_state_privacy_level_check" CHECK ("privacy_level" IN ('generic', 'project', 'task')),
  CONSTRAINT "slack_presence_state_org_ceiling_check" CHECK ("org_ceiling" IN ('generic', 'project', 'task'))
);

--> statement-breakpoint
ALTER TABLE "public"."slack_presence_state"
ADD CONSTRAINT "slack_presence_state_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_presence_state"
ADD CONSTRAINT "slack_presence_state_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."slack_presence_state"
ADD CONSTRAINT "slack_presence_state_integration_id_integration_id_fk" FOREIGN KEY ("integration_id") REFERENCES "public"."integration" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
CREATE UNIQUE INDEX "slack_presence_state_user_team_uq" ON "public"."slack_presence_state" USING btree ("user_id", "team_id");

--> statement-breakpoint
CREATE INDEX "slack_presence_state_org_idx" ON "public"."slack_presence_state" USING btree ("organization_id");

--> statement-breakpoint
CREATE INDEX "slack_presence_state_integration_idx" ON "public"."slack_presence_state" USING btree ("integration_id");
