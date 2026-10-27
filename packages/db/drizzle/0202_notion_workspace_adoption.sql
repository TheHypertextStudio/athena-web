-- Names are schema-qualified for the same reason as 0198: 0194 sets a LOCAL search_path of
-- pg_catalog, and a batch of pending migrations runs in one transaction.
CREATE UNIQUE INDEX "integration_id_org_uq" ON "public"."integration" ("id", "organization_id");

--> statement-breakpoint
CREATE TABLE "public"."notion_workspace" (
  "id" text PRIMARY KEY NOT NULL,
  "organization_id" text NOT NULL REFERENCES "public"."organization" ("id") ON DELETE CASCADE,
  "integration_id" text NOT NULL,
  "provider_workspace_id" text,
  "home_page_id" text,
  "state" text DEFAULT 'review' NOT NULL,
  "revision" integer DEFAULT 1 NOT NULL,
  "policy" jsonb,
  "snapshot" jsonb,
  "manifest" jsonb,
  "fingerprint" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notion_workspace_integration_org_fk" FOREIGN KEY ("integration_id", "organization_id") REFERENCES "public"."integration" ("id", "organization_id") ON DELETE CASCADE,
  CONSTRAINT "notion_workspace_revision_positive" CHECK ("revision" > 0),
  CONSTRAINT "notion_workspace_state_check" CHECK (
    "state" IN (
      'discovery',
      'review',
      'provisioning',
      'active',
      'attention',
      'paused'
    )
  )
);

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_integration_uq" ON "public"."notion_workspace" ("integration_id");

--> statement-breakpoint
CREATE TABLE "public"."notion_workspace_source" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "public"."notion_workspace" ("id") ON DELETE CASCADE,
  "entity_type" text NOT NULL,
  "external_data_source_id" text NOT NULL,
  "external_database_id" text,
  "is_primary" boolean DEFAULT false NOT NULL,
  "field_map" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "legacy_binding_id" text,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL
);

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_source_provider_uq" ON "public"."notion_workspace_source" ("workspace_id", "external_data_source_id");

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_source_scope_uq" ON "public"."notion_workspace_source" ("workspace_id", "id", "entity_type");

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_source_primary_uq" ON "public"."notion_workspace_source" ("workspace_id", "entity_type")
WHERE
  "is_primary";

--> statement-breakpoint
CREATE TABLE "public"."notion_workspace_record" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "public"."notion_workspace" ("id") ON DELETE CASCADE,
  "source_binding_id" text NOT NULL,
  "entity_type" text NOT NULL,
  "entity_id" text NOT NULL,
  "external_page_id" text NOT NULL,
  "role" text DEFAULT 'candidate' NOT NULL,
  "field_anchors" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notion_workspace_record_source_fk" FOREIGN KEY (
    "workspace_id",
    "source_binding_id",
    "entity_type"
  ) REFERENCES "public"."notion_workspace_source" ("workspace_id", "id", "entity_type") ON DELETE CASCADE,
  CONSTRAINT "notion_workspace_record_role_check" CHECK ("role" IN ('canonical', 'alias', 'candidate'))
);

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_record_page_uq" ON "public"."notion_workspace_record" ("workspace_id", "external_page_id");

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_record_scope_uq" ON "public"."notion_workspace_record" ("workspace_id", "id");

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_record_canonical_uq" ON "public"."notion_workspace_record" ("workspace_id", "entity_type", "entity_id")
WHERE
  "role" = 'canonical';

--> statement-breakpoint
CREATE TABLE "public"."notion_workspace_object" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "public"."notion_workspace" ("id") ON DELETE CASCADE,
  "record_binding_id" text,
  "object_key" text NOT NULL,
  "kind" text NOT NULL,
  "external_id" text,
  "configuration" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "user_overrides" jsonb DEFAULT '{}'::jsonb NOT NULL,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notion_workspace_object_record_fk" FOREIGN KEY ("workspace_id", "record_binding_id") REFERENCES "public"."notion_workspace_record" ("workspace_id", "id") ON DELETE CASCADE,
  CONSTRAINT "notion_workspace_object_kind_check" CHECK (
    "kind" IN ('section', 'block', 'container', 'view')
  )
);

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_object_key_uq" ON "public"."notion_workspace_object" ("workspace_id", "object_key");

--> statement-breakpoint
CREATE TABLE "public"."notion_workspace_operation" (
  "id" text PRIMARY KEY NOT NULL,
  "workspace_id" text NOT NULL REFERENCES "public"."notion_workspace" ("id") ON DELETE CASCADE,
  "operation_key" text NOT NULL,
  "fingerprint" text NOT NULL,
  "expected_revision" integer NOT NULL,
  "state" text DEFAULT 'needs_review' NOT NULL,
  "intent" jsonb NOT NULL,
  "provider_result" jsonb,
  "created_at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "notion_workspace_operation_revision_positive" CHECK ("expected_revision" > 0),
  CONSTRAINT "notion_workspace_operation_state_check" CHECK (
    "state" IN ('needs_review', 'pending', 'applied', 'failed')
  )
);

--> statement-breakpoint
CREATE UNIQUE INDEX "notion_workspace_operation_key_uq" ON "public"."notion_workspace_operation" ("workspace_id", "operation_key");
