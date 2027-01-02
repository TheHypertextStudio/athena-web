-- Whether a published brief's video and audio are public. Existing briefs start as false, because
-- their authors were told only pictures were public. Publishing again sets it.
-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
ALTER TABLE "public"."publication"
ADD COLUMN "shares_media" boolean DEFAULT false NOT NULL;
