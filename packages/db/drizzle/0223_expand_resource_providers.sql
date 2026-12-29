-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'jira';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'github';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'linear';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'loom';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'youtube';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'miro';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'canva';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'coda';

--> statement-breakpoint
ALTER TYPE "public"."resource_provider"
ADD VALUE IF NOT EXISTS 'airtable';
