-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Context handed to a running agent session or work claim, deleted when that work ends.
CREATE TABLE "public"."session_context_item" (
  "id" text PRIMARY KEY NOT NULL,
  "session_id" text REFERENCES "public"."agent_session"("id") ON DELETE set null,
  "claim_id" text REFERENCES "public"."work_claim"("id") ON DELETE set null,
  "organization_id" text REFERENCES "public"."organization"("id") ON DELETE set null,
  "kind" text NOT NULL,
  "title" text NOT NULL,
  "body" text,
  "url" text,
  "blob_key" text,
  "file_name" text,
  "mime_type" text,
  "byte_size" integer,
  "created_by_user_id" text REFERENCES "public"."user"("id") ON DELETE set null,
  "created_by_actor_id" text REFERENCES "public"."actor"("id") ON DELETE set null,
  "attachment_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "session_context_item_owner_check" CHECK (num_nonnulls("session_id", "claim_id") <= 1),
  CONSTRAINT "session_context_item_content_check" CHECK (("kind" = 'text' and "body" is not null) or ("kind" = 'url' and "url" is not null) or ("kind" = 'file' and "blob_key" is not null and "file_name" is not null and "mime_type" is not null and "byte_size" is not null))
);

--> statement-breakpoint
CREATE INDEX "session_context_item_session_idx" ON "public"."session_context_item" USING btree ("session_id", "created_at");

--> statement-breakpoint
CREATE INDEX "session_context_item_claim_idx" ON "public"."session_context_item" USING btree ("claim_id", "created_at");
