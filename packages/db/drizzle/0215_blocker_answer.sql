-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- A blocked claim waits on a person's answer, or on the task it names.
ALTER TABLE "public"."work_claim" ADD COLUMN "blocker_task_id" text;
--> statement-breakpoint
ALTER TABLE "public"."work_claim" ADD COLUMN "blocker_answer" text;
--> statement-breakpoint
ALTER TABLE "public"."work_claim" ADD COLUMN "blocker_answered_by" text;
--> statement-breakpoint
ALTER TABLE "public"."work_claim" ADD COLUMN "blocker_answered_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "public"."work_claim" ADD CONSTRAINT "work_claim_blocker_task_id_task_id_fk" FOREIGN KEY ("blocker_task_id") REFERENCES "public"."task"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "public"."work_claim" ADD CONSTRAINT "work_claim_blocker_answered_by_actor_id_fk" FOREIGN KEY ("blocker_answered_by") REFERENCES "public"."actor"("id") ON DELETE set null ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "public"."work_claim" ADD CONSTRAINT "work_claim_blocker_answer_check" CHECK (("blocker_answer" IS NULL) = ("blocker_answered_at" IS NULL));
