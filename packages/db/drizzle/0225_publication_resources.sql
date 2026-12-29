-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
CREATE TABLE "public"."publication_resource" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "publication_id" text NOT NULL,
  "resource_kind" text NOT NULL,
  "resource_id" text NOT NULL,
  "created_by" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "publication_resource_kind_check" CHECK (
    "resource_kind" IN ('attachment', 'external_resource')
  )
);

--> statement-breakpoint
ALTER TABLE "public"."publication_resource"
ADD CONSTRAINT "publication_resource_publication_id_publication_id_fk" FOREIGN KEY ("publication_id") REFERENCES "public"."publication" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
CREATE UNIQUE INDEX "publication_resource_uq" ON "public"."publication_resource" USING btree ("publication_id", "resource_kind", "resource_id");

--> statement-breakpoint
CREATE INDEX "publication_resource_org_idx" ON "public"."publication_resource" USING btree ("organization_id", "publication_id");
