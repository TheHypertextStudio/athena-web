-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Search documents now hold the text inside files, so the full-text vector is stored instead of
-- being recomputed for every row a query considers.
DROP INDEX "public"."search_document_text_gin";

--> statement-breakpoint
ALTER TABLE "public"."search_document" ADD COLUMN "text_vector" "tsvector" GENERATED ALWAYS AS (setweight(to_tsvector('simple', coalesce("title", '')), 'A') || setweight(to_tsvector('simple', coalesce("summary", '')), 'B') || setweight(to_tsvector('simple', coalesce("body", '')), 'C')) STORED;

--> statement-breakpoint
CREATE INDEX "search_document_text_gin" ON "public"."search_document" USING gin ("text_vector");

--> statement-breakpoint
-- Files and links added before this release are indexed again, to pick up the text inside them and
-- their Library types. The cast lets this run in the transaction that adds 'draft' to the type.
INSERT INTO "public"."search_index_job" ("id", "organization_id", "source_table", "entity_id", "operation", "reason", "dedupe_key")
SELECT upper(substr(md5('library-text:' || a."id"), 1, 26)), a."organization_id", 'attachment', a."id", 'upsert', 'repair', a."organization_id" || ':attachment:' || a."id" || ':upsert:repair:'
FROM "public"."attachment" a
WHERE a."subject_type"::text <> 'draft'
ON CONFLICT DO NOTHING;

--> statement-breakpoint
INSERT INTO "public"."search_index_job" ("id", "organization_id", "source_table", "entity_id", "operation", "reason", "dedupe_key")
SELECT upper(substr(md5('library-type:' || r."id"), 1, 26)), r."organization_id", 'external_resource', r."id", 'upsert', 'repair', r."organization_id" || ':external_resource:' || r."id" || ':upsert:repair:'
FROM "public"."external_resource" r
ON CONFLICT DO NOTHING;
