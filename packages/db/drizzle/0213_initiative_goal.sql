-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Progress toward a goal amount, such as money raised in a fundraising campaign.
ALTER TABLE "public"."initiative" ADD COLUMN "goal" jsonb;
