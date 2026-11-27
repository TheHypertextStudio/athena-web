ALTER TABLE "actor"
ADD COLUMN IF NOT EXISTS "affiliation" text;

--> statement-breakpoint
DO $$ BEGIN
  CREATE TYPE "person_contact_kind" AS ENUM ('email', 'phone');
EXCEPTION
  WHEN duplicate_object THEN NULL;
END $$;

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "person_contact" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "organization" ("id") ON DELETE CASCADE,
  "actor_id" text NOT NULL REFERENCES "actor" ("id") ON DELETE CASCADE,
  "kind" "person_contact_kind" NOT NULL,
  "value" text NOT NULL,
  "normalized_value" text NOT NULL,
  "label" text,
  "position" integer NOT NULL DEFAULT 0,
  "created_at" timestamp with time zone NOT NULL DEFAULT now()
);

--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "person_contact_actor_value_uq" ON "person_contact" ("actor_id", "kind", "normalized_value");

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "person_contact_match_idx" ON "person_contact" ("organization_id", "kind", "normalized_value");
