-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Whether a free Lattice machine takes tasks from the agent work queue.
ALTER TABLE "public"."lattice_connection" ADD COLUMN "ready_work" boolean DEFAULT true NOT NULL;
