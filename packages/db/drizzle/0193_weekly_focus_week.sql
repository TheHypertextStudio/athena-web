CREATE TABLE "weekly_focus_week" (
  "id" text PRIMARY KEY NOT NULL,
  "hub_id" text NOT NULL REFERENCES "hub" ("id") ON DELETE cascade,
  "week_start_date" date NOT NULL,
  "revision" integer DEFAULT 0 NOT NULL,
  "draft" jsonb,
  "accepted" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "check_ins" jsonb DEFAULT '[]'::jsonb NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE UNIQUE INDEX "weekly_focus_week_hub_date_uq" ON "weekly_focus_week" ("hub_id", "week_start_date");
