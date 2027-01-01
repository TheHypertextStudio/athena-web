-- The Initiative a person chose to show a Project under. Null means no choice was made, and a
-- choice the Project no longer links to is ignored by readers.
-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
ALTER TABLE "public"."project" ADD COLUMN "main_initiative_id" text;
--> statement-breakpoint
ALTER TABLE "public"."project" ADD CONSTRAINT "project_main_initiative_id_initiative_id_fk"
  FOREIGN KEY ("main_initiative_id") REFERENCES "public"."initiative"("id") ON DELETE set null;
