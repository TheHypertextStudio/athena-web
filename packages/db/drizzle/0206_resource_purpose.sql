-- Names are schema-qualified for the same reason as 0198: 0194 sets a LOCAL search_path of
-- pg_catalog, and a batch of pending migrations runs in one transaction.
ALTER TABLE "public"."attachment"
ADD COLUMN IF NOT EXISTS "purpose" text DEFAULT 'reference' NOT NULL;

--> statement-breakpoint
ALTER TABLE "public"."attachment"
ADD COLUMN IF NOT EXISTS "note" text DEFAULT '' NOT NULL;

--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "public"."attachment" ADD CONSTRAINT "attachment_purpose_check" CHECK ("attachment"."purpose" in ('guidance', 'decision', 'reference', 'question'));
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

--> statement-breakpoint
DO $$ BEGIN
	ALTER TABLE "public"."attachment" ADD CONSTRAINT "attachment_note_check" CHECK (length("attachment"."note") <= 4000);
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

--> statement-breakpoint
-- The staging database alone holds this table, created by an earlier build of source details
-- under migration 0171. Purpose and note now live on the resource itself.
DROP TABLE IF EXISTS "public"."context_annotation";
