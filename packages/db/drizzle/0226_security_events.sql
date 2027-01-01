-- Provider-agnostic identity provider security event deduplication and identity state.
-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
CREATE TABLE IF NOT EXISTS "public"."security_event_dedup" (
  "provider_id" text NOT NULL,
  "jti" text NOT NULL,
  "event_types" text NOT NULL,
  "received_at" timestamp with time zone NOT NULL,
  "expires_at" timestamp with time zone NOT NULL,
  CONSTRAINT "security_event_dedup_provider_id_jti_pk" PRIMARY KEY ("provider_id", "jti")
);

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "security_event_dedup_expires_at_idx" ON "public"."security_event_dedup" USING btree ("expires_at");

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."identity_provider_security_state" (
  "provider_id" text NOT NULL,
  "provider_subject" text NOT NULL,
  "signin_disabled" boolean DEFAULT false NOT NULL,
  "disabled_reason" text,
  "disabled_at" timestamp with time zone,
  "updated_at" timestamp with time zone NOT NULL,
  CONSTRAINT "identity_provider_security_state_provider_id_provider_subject_pk" PRIMARY KEY ("provider_id", "provider_subject")
);
