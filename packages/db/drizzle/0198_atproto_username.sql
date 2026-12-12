-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle runs
-- a batch of pending migrations in one transaction, so an unqualified name would land in pg_catalog.
-- ATProto handles become Docket usernames. A DID belongs to one person, and a person has one
-- ATProto account, so its handle is unambiguous wherever their name is shown.
CREATE UNIQUE INDEX "account_atproto_did_uq" ON "public"."account" USING btree ("account_id") WHERE "account"."provider_id" = 'atproto';--> statement-breakpoint
CREATE UNIQUE INDEX "account_atproto_user_uq" ON "public"."account" USING btree ("user_id") WHERE "account"."provider_id" = 'atproto';--> statement-breakpoint
-- The last verified handle per DID. A cache only: readers refresh rows older than a day, because
-- the handle belongs to the person's own server and can change at any time.
CREATE TABLE "public"."atproto_handle" (
	"did" text PRIMARY KEY NOT NULL,
	"handle" text,
	"verified_at" timestamp NOT NULL
);
