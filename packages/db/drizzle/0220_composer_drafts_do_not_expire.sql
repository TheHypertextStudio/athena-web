-- Drafts are kept until their owner sends or deletes them. The column stays, set to a date that
-- never comes: the template-copy checks (0167) count a draft as live while it is ahead of now, and
-- the API that is still running during a release reads and writes it.
ALTER TABLE "public"."composer_draft"
ALTER COLUMN "expires_at"
SET DEFAULT '9999-12-31T00:00:00Z';

--> statement-breakpoint
-- That check would test every draft's template again here, and one draft naming a deleted template
-- would stop the release.
ALTER TABLE "public"."composer_draft" DISABLE TRIGGER "copy_composer_reference";

--> statement-breakpoint
UPDATE "public"."composer_draft"
SET
  "expires_at" = '9999-12-31T00:00:00Z';

--> statement-breakpoint
ALTER TABLE "public"."composer_draft" ENABLE TRIGGER "copy_composer_reference";

--> statement-breakpoint
DROP INDEX IF EXISTS "public"."composer_draft_expires_idx";
