-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Track how many times a person has deferred each Needs you item, so repeated deferrals push back.
ALTER TABLE "public"."needs_you_hold"
ADD COLUMN "defer_count" integer DEFAULT 0 NOT NULL,
ADD COLUMN "last_deferred_at" timestamp with time zone,
ADD COLUMN "last_defer_reason" text;

--> statement-breakpoint
ALTER TABLE "public"."needs_you_hold"
ADD CONSTRAINT "needs_you_hold_defer_count_check" CHECK ("defer_count" >= 0);

--> statement-breakpoint
CREATE INDEX "needs_you_hold_owner_deferred_idx" ON "public"."needs_you_hold" USING btree ("owner_user_id", "last_deferred_at");
