-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Which open tasks agents may take from the work queue. Existing workspaces keep the label rule.
ALTER TABLE "public"."organization" ADD COLUMN "agent_pickup" text DEFAULT 'labeled' NOT NULL;
--> statement-breakpoint
ALTER TABLE "public"."organization" ADD CONSTRAINT "organization_agent_pickup_valid" CHECK ("agent_pickup" IN ('labeled', 'unassigned'));
