-- Names are schema-qualified for the same reason as 0198: 0194 sets a LOCAL search_path of
-- pg_catalog, and a batch of pending migrations runs in one transaction.
-- Better Auth 1.7 adds a lockout to recovery codes, key metadata to the JWKS, RFC 8707 resource
-- and DPoP bindings to OAuth tokens, and a registry of protected resources. Every column is
-- nullable or defaulted, so a 1.6 build keeps running against this schema during a rollback.
ALTER TABLE "public"."two_factor"
ADD COLUMN IF NOT EXISTS "failed_verification_count" integer DEFAULT 0;

--> statement-breakpoint
ALTER TABLE "public"."two_factor"
ADD COLUMN IF NOT EXISTS "locked_until" timestamp;

--> statement-breakpoint
ALTER TABLE "public"."jwks"
ADD COLUMN IF NOT EXISTS "alg" text;

--> statement-breakpoint
ALTER TABLE "public"."jwks"
ADD COLUMN IF NOT EXISTS "crv" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "client_discovery_id" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "client_credentials_scopes" text[] DEFAULT '{}'::text[];

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "backchannel_logout_uri" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "backchannel_logout_session_required" boolean;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "application_type" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "jwks" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "jwks_uri" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_client"
ADD COLUMN IF NOT EXISTS "dpop_bound_access_tokens" boolean DEFAULT false;

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "authorization_code_id" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "resources" text[];

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "requested_user_info_claims" text[];

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "rotated_at" timestamp;

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "rotation_replay_response" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "rotation_replay_expires_at" timestamp;

--> statement-breakpoint
ALTER TABLE "public"."oauth_refresh_token"
ADD COLUMN IF NOT EXISTS "confirmation" jsonb;

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_refresh_token_authorization_code_id_idx" ON "public"."oauth_refresh_token" USING btree ("authorization_code_id");

--> statement-breakpoint
ALTER TABLE "public"."oauth_access_token"
ADD COLUMN IF NOT EXISTS "authorization_code_id" text;

--> statement-breakpoint
ALTER TABLE "public"."oauth_access_token"
ADD COLUMN IF NOT EXISTS "resources" text[];

--> statement-breakpoint
ALTER TABLE "public"."oauth_access_token"
ADD COLUMN IF NOT EXISTS "requested_user_info_claims" text[];

--> statement-breakpoint
ALTER TABLE "public"."oauth_access_token"
ADD COLUMN IF NOT EXISTS "revoked" timestamp;

--> statement-breakpoint
ALTER TABLE "public"."oauth_access_token"
ADD COLUMN IF NOT EXISTS "confirmation" jsonb;

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_access_token_authorization_code_id_idx" ON "public"."oauth_access_token" USING btree ("authorization_code_id");

--> statement-breakpoint
ALTER TABLE "public"."oauth_consent"
ADD COLUMN IF NOT EXISTS "resources" text[];

--> statement-breakpoint
ALTER TABLE "public"."oauth_consent"
ADD COLUMN IF NOT EXISTS "requested_user_info_claims" text[];

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."oauth_resource" (
  "id" text PRIMARY KEY NOT NULL,
  "identifier" text NOT NULL,
  "name" text NOT NULL,
  "access_token_ttl" integer,
  "refresh_token_ttl" integer,
  "signing_algorithm" text,
  "signing_key_id" text,
  "allowed_scopes" text[],
  "custom_claims" jsonb,
  "dpop_bound_access_tokens_required" boolean DEFAULT false,
  "disabled" boolean DEFAULT false,
  "created_at" timestamp,
  "updated_at" timestamp,
  "policy_version" integer DEFAULT 1,
  "metadata" jsonb,
  CONSTRAINT "oauth_resource_identifier_uq" UNIQUE ("identifier")
);

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."oauth_client_resource" (
  "id" text PRIMARY KEY NOT NULL,
  "client_id" text NOT NULL,
  "resource_id" text NOT NULL,
  "metadata" jsonb,
  "created_at" timestamp,
  CONSTRAINT "oauth_client_resource_client_id_oauth_client_client_id_fk" FOREIGN KEY ("client_id") REFERENCES "public"."oauth_client" ("client_id") ON DELETE cascade ON UPDATE no action,
  CONSTRAINT "oauth_client_resource_resource_id_oauth_resource_identifier_fk" FOREIGN KEY ("resource_id") REFERENCES "public"."oauth_resource" ("identifier") ON DELETE cascade ON UPDATE no action
);

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_client_resource_client_id_idx" ON "public"."oauth_client_resource" USING btree ("client_id");

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_client_resource_resource_id_idx" ON "public"."oauth_client_resource" USING btree ("resource_id");

--> statement-breakpoint
CREATE UNIQUE INDEX IF NOT EXISTS "oauth_client_resource_client_id_resource_id_uq" ON "public"."oauth_client_resource" USING btree ("client_id", "resource_id");

--> statement-breakpoint
CREATE TABLE IF NOT EXISTS "public"."oauth_client_assertion" (
  "id" text PRIMARY KEY NOT NULL,
  "expires_at" timestamp NOT NULL
);

--> statement-breakpoint
CREATE INDEX IF NOT EXISTS "oauth_client_assertion_expires_at_idx" ON "public"."oauth_client_assertion" USING btree ("expires_at");

--> statement-breakpoint
-- Better Auth 1.7 reads a client's kind from application_type and treats a client with no
-- token_endpoint_auth_method as client_secret_basic, so carry the retired 1.6 columns forward.
UPDATE "public"."oauth_client"
SET
  "application_type" = "type"
WHERE
  "application_type" IS NULL
  AND "type" IN ('web', 'native');

--> statement-breakpoint
UPDATE "public"."oauth_client"
SET
  "token_endpoint_auth_method" = 'none'
WHERE
  "token_endpoint_auth_method" IS NULL
  AND "public" IS TRUE;

--> statement-breakpoint
-- Better Auth 1.7 keys a Microsoft account by the directory `oid` claim instead of the app-specific
-- `sub`. Each linked account kept the ID token Microsoft's token endpoint returned, so its `oid`
-- re-keys the account and every row that names it. An account without a readable token keeps its
-- old key, and its owner links Outlook again.
CREATE OR REPLACE FUNCTION pg_temp.docket_id_token_oid (id_token text) RETURNS text LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  payload text := split_part(id_token, '.', 2);
  oid text;
BEGIN
  IF id_token !~ '^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]*$' THEN
    RETURN NULL;
  END IF;
  payload := rpad(translate(payload, '-_', '+/'), ((length(payload) + 3) / 4) * 4, '=');
  oid := convert_from(decode(payload, 'base64'), 'UTF8')::jsonb ->> 'oid';
  IF oid ~ '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$' THEN
    RETURN lower(oid);
  END IF;
  RETURN NULL;
EXCEPTION
  WHEN others THEN
    RETURN NULL;
END;
$$;

--> statement-breakpoint
CREATE TEMP TABLE docket_microsoft_account_oid ON
COMMIT
DROP AS
SELECT
  "id",
  "user_id",
  "account_id" AS "sub",
  pg_temp.docket_id_token_oid ("id_token") AS "oid"
FROM
  "public"."account"
WHERE
  "provider_id" = 'microsoft';

--> statement-breakpoint
DELETE FROM docket_microsoft_account_oid
WHERE
  "oid" IS NULL
  OR "oid" = "sub";

--> statement-breakpoint
ALTER TABLE "public"."calendar_connection"
DROP CONSTRAINT IF EXISTS "calendar_connection_linked_account_fk";

--> statement-breakpoint
UPDATE "public"."account" AS a
SET
  "account_id" = m."oid",
  "updated_at" = now()
FROM
  docket_microsoft_account_oid AS m
WHERE
  a."id" = m."id";

--> statement-breakpoint
UPDATE "public"."calendar_connection" AS c
SET
  "external_account_id" = m."oid"
FROM
  docket_microsoft_account_oid AS m
WHERE
  c."user_id" = m."user_id"
  AND c."provider" = 'microsoft'
  AND c."external_account_id" = m."sub";

--> statement-breakpoint
UPDATE "public"."integration" AS i
SET
  "external_account_id" = m."oid"
FROM
  docket_microsoft_account_oid AS m
WHERE
  i."provider" = 'outlook'
  AND i."external_account_id" = m."sub";

--> statement-breakpoint
ALTER TABLE "public"."calendar_connection"
ADD CONSTRAINT "calendar_connection_linked_account_fk" FOREIGN KEY ("user_id", "provider", "external_account_id") REFERENCES "public"."account" ("user_id", "provider_id", "account_id") ON DELETE CASCADE ON UPDATE NO ACTION;
