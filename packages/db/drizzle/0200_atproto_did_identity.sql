-- Names are schema-qualified for the same reason as 0198: 0194 sets a LOCAL search_path of
-- pg_catalog, and a batch of pending migrations runs in one transaction.
-- An ATProto DID becomes the account's own identity instead of one of its linked logins
-- (docs/engineering/specs/atproto-sign-in.md). It lives on the user row, unique, set once.
ALTER TABLE "public"."user" ADD COLUMN "did" text;--> statement-breakpoint
CREATE UNIQUE INDEX "user_did_uq" ON "public"."user" USING btree ("did");--> statement-breakpoint
-- 0198 already allowed one ATProto account per person and one person per DID, so this copy cannot
-- collide.
UPDATE "public"."user" AS "u"
SET "did" = "a"."account_id"
FROM "public"."account" AS "a"
WHERE "a"."user_id" = "u"."id" AND "a"."provider_id" = 'atproto';--> statement-breakpoint
DELETE FROM "public"."account" WHERE "provider_id" = 'atproto';--> statement-breakpoint
DROP INDEX "public"."account_atproto_did_uq";--> statement-breakpoint
DROP INDEX "public"."account_atproto_user_uq";--> statement-breakpoint
-- The host people sign in at, cached beside the handle for display.
ALTER TABLE "public"."atproto_handle" ADD COLUMN "server" text;--> statement-breakpoint
-- The handle the DID document names, verified or not, so its owner always sees their username.
ALTER TABLE "public"."atproto_handle" ADD COLUMN "claimed_handle" text;
