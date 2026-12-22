-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- What each person wants from each kind of calendar event, and the tasks made for each event.
CREATE TABLE "public"."event_task_setting" (
  "user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
  "category" text NOT NULL,
  "mode" text,
  "template_id" text REFERENCES "public"."template"("id") ON DELETE set null,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "event_task_setting_user_id_category_pk" PRIMARY KEY("user_id", "category"),
  CONSTRAINT "event_task_setting_mode_check" CHECK ("mode" IS NULL OR "mode" IN ('off', 'tasks', 'tasks_and_suggestions'))
);

--> statement-breakpoint
CREATE TABLE "public"."event_task_generation" (
  "id" text PRIMARY KEY NOT NULL,
  "user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
  "event_key" text NOT NULL,
  "calendar_item_id" text REFERENCES "public"."calendar_item"("id") ON DELETE set null,
  "category" text NOT NULL,
  "organization_id" text NOT NULL REFERENCES "public"."organization"("id") ON DELETE cascade,
  "root_task_id" text NOT NULL,
  "event_date" date NOT NULL,
  "baselines" jsonb NOT NULL,
  "retired_at" timestamp with time zone,
  "archived_task_ids" text[] DEFAULT '{}'::text[] NOT NULL,
  "session_id" text REFERENCES "public"."agent_session"("id") ON DELETE set null,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE UNIQUE INDEX "event_task_generation_user_event_uq" ON "public"."event_task_generation" USING btree ("user_id", "event_key");

--> statement-breakpoint
CREATE INDEX "event_task_generation_user_date_idx" ON "public"."event_task_generation" USING btree ("user_id", "event_date");
