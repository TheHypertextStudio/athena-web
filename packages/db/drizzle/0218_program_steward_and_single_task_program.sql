-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Clear redundant direct program links on tasks already filed inside a project before enforcing
-- the single-program lineage CHECK constraint.
UPDATE "public"."task"
SET
  "program_id" = NULL
WHERE
  "project_id" IS NOT NULL
  AND "program_id" IS NOT NULL;

--> statement-breakpoint
ALTER TABLE "public"."program"
ADD COLUMN "team_id" text,
ADD COLUMN "update_cadence" "public"."initiative_update_cadence" DEFAULT 'monthly' NOT NULL;

--> statement-breakpoint
ALTER TABLE "public"."program"
ADD CONSTRAINT "program_team_id_team_id_fk" FOREIGN KEY ("team_id") REFERENCES "public"."team" ("id") ON DELETE set null ON UPDATE no action;

--> statement-breakpoint
CREATE INDEX "program_team_idx" ON "public"."program" USING btree ("team_id");

--> statement-breakpoint
ALTER TABLE "public"."task"
ADD CONSTRAINT "task_single_program_source" CHECK (
  "project_id" is null
  or "program_id" is null
);
