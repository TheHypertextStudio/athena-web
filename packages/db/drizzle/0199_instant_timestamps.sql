-- Names are schema-qualified for the same reason as 0198: 0194 sets a LOCAL search_path of
-- pg_catalog, and a batch of pending migrations runs in one transaction.
-- Both columns were added as naive timestamps after the timestamptz rule. The API writes each from a
-- JavaScript Date, which drizzle stores as UTC, so existing values are read as UTC instants.
ALTER TABLE "public"."hub"
ALTER COLUMN "since_seen_through"
SET DATA TYPE timestamp with time zone USING "since_seen_through" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."atproto_handle"
ALTER COLUMN "verified_at"
SET DATA TYPE timestamp with time zone USING "verified_at" AT TIME ZONE 'UTC';
