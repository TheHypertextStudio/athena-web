-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Agent work-queue claims. The partial unique index allows one live claim per task, which is what
-- makes concurrent next_work calls unable to hand out the same task.
CREATE TABLE "public"."work_claim" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "public"."organization"("id") ON DELETE cascade,
  "task_id" text NOT NULL REFERENCES "public"."task"("id") ON DELETE cascade,
  "claimant_actor_id" text NOT NULL REFERENCES "public"."actor"("id") ON DELETE cascade,
  "client_id" text,
  "client_name" text,
  "session_key" text,
  "claimed_at" timestamp with time zone DEFAULT now() NOT NULL,
  "last_activity_at" timestamp with time zone DEFAULT now() NOT NULL,
  "released_at" timestamp with time zone,
  "outcome" text,
  "summary" text,
  "blocker_reason" text,
  CONSTRAINT "work_claim_outcome_check" CHECK ("outcome" IS NULL OR "outcome" IN ('done', 'needs_review', 'blocked', 'expired')),
  CONSTRAINT "work_claim_released_outcome_check" CHECK (("released_at" IS NULL) = ("outcome" IS NULL))
);

--> statement-breakpoint
CREATE UNIQUE INDEX "work_claim_live_task_uq" ON "public"."work_claim" USING btree ("task_id") WHERE "released_at" IS NULL;

--> statement-breakpoint
CREATE INDEX "work_claim_claimant_idx" ON "public"."work_claim" USING btree ("claimant_actor_id", "released_at");

--> statement-breakpoint
CREATE INDEX "work_claim_review_idx" ON "public"."work_claim" USING btree ("organization_id", "outcome");
