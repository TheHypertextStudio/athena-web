-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
CREATE TABLE "public"."document_media" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL,
  "created_by" text,
  "created_at" timestamp DEFAULT now() NOT NULL,
  "updated_at" timestamp DEFAULT now() NOT NULL,
  "archived_at" timestamp,
  "blob_key" text NOT NULL,
  "file_name" text NOT NULL,
  "mime_type" text NOT NULL,
  "media_kind" text NOT NULL,
  "byte_size" integer NOT NULL,
  CONSTRAINT "document_media_kind_check" CHECK ("media_kind" IN ('video', 'audio', 'file'))
);

--> statement-breakpoint
ALTER TABLE "public"."document_media"
ADD CONSTRAINT "document_media_organization_id_organization_id_fk" FOREIGN KEY ("organization_id") REFERENCES "public"."organization" ("id") ON DELETE cascade ON UPDATE no action;

--> statement-breakpoint
ALTER TABLE "public"."document_media"
ADD CONSTRAINT "document_media_created_by_actor_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."actor" ("id") ON DELETE set null ON UPDATE no action;

--> statement-breakpoint
CREATE INDEX "document_media_org_idx" ON "public"."document_media" USING btree ("organization_id");
