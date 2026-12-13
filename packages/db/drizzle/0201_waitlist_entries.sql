-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Public product waitlist signups submitted from preview/production marketing surfaces before
-- session onboarding opens.
CREATE TABLE "public"."waitlist_entry" (
  "id" text PRIMARY KEY NOT NULL,
  "email" text NOT NULL,
  "normalized_email" text NOT NULL,
  "product" text DEFAULT 'athena' NOT NULL,
  "source" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE UNIQUE INDEX "waitlist_entry_product_email_uq" ON "public"."waitlist_entry" USING btree ("product", "normalized_email");
