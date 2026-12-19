-- Names are schema-qualified for the same reason as 0198: 0194 sets a LOCAL search_path of
-- pg_catalog, and a batch of pending migrations runs in one transaction.
-- 0207 added the Better Auth 1.7 lockout, rotation, revocation and resource-registry times as naive
-- timestamps, against the rule that every timestamp stores an instant. Better Auth writes each from
-- a JavaScript Date, which drizzle stores as UTC, so existing values are read as UTC instants.
ALTER TABLE "public"."two_factor"
ALTER COLUMN "locked_until"
SET DATA TYPE timestamp with time zone USING "locked_until" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ALTER COLUMN "rotated_at"
SET DATA TYPE timestamp with time zone USING "rotated_at" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ALTER COLUMN "rotation_replay_expires_at"
SET DATA TYPE timestamp with time zone USING "rotation_replay_expires_at" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_access_token"
ALTER COLUMN "revoked"
SET DATA TYPE timestamp with time zone USING "revoked" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_resource"
ALTER COLUMN "created_at"
SET DATA TYPE timestamp with time zone USING "created_at" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_resource"
ALTER COLUMN "updated_at"
SET DATA TYPE timestamp with time zone USING "updated_at" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_client_resource"
ALTER COLUMN "created_at"
SET DATA TYPE timestamp with time zone USING "created_at" AT TIME ZONE 'UTC';

--> statement-breakpoint
ALTER TABLE "public"."oauth_client_assertion"
ALTER COLUMN "expires_at"
SET DATA TYPE timestamp with time zone USING "expires_at" AT TIME ZONE 'UTC';
