-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- What a person did with a Needs you item: deferred it, or asked someone for context first.
CREATE TABLE "public"."needs_you_hold" (
  "id" text PRIMARY KEY NOT NULL,
  "owner_user_id" text NOT NULL REFERENCES "public"."user"("id") ON DELETE cascade,
  "item_key" text NOT NULL,
  "deferred_until" timestamp with time zone,
  "context_target" text,
  "session_id" text REFERENCES "public"."agent_session"("id") ON DELETE cascade,
  "asked_actor_id" text REFERENCES "public"."actor"("id") ON DELETE cascade,
  "note" text,
  "wait_until" timestamp with time zone,
  "answer" text,
  "answered_at" timestamp with time zone,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "needs_you_hold_target_check" CHECK (("context_target" IS NULL AND "session_id" IS NULL AND "asked_actor_id" IS NULL)
    OR ("context_target" = 'athena' AND "session_id" IS NOT NULL AND "asked_actor_id" IS NULL)
    OR ("context_target" = 'member' AND "asked_actor_id" IS NOT NULL AND "session_id" IS NULL)),
  CONSTRAINT "needs_you_hold_answer_check" CHECK (("answer" IS NULL) = ("answered_at" IS NULL))
);

--> statement-breakpoint
CREATE UNIQUE INDEX "needs_you_hold_owner_item_uq" ON "public"."needs_you_hold" USING btree ("owner_user_id", "item_key");

--> statement-breakpoint
CREATE INDEX "needs_you_hold_asked_idx" ON "public"."needs_you_hold" USING btree ("asked_actor_id", "answered_at");

--> statement-breakpoint
CREATE INDEX "needs_you_hold_updated_idx" ON "public"."needs_you_hold" USING btree ("updated_at");
