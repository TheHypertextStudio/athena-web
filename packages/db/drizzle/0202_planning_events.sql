-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- One row per decision about planned work: deferred, removed, carried over or completed. Private
-- to the Hub that owns it; planning reads it to see deferral patterns.
CREATE TABLE "public"."planning_event" (
  "id" text PRIMARY KEY NOT NULL,
  "hub_id" text NOT NULL REFERENCES "public"."hub"("id") ON DELETE cascade,
  "user_id" text NOT NULL,
  "date" date NOT NULL,
  "task_id" text NOT NULL,
  "organization_id" text NOT NULL,
  "kind" text NOT NULL,
  "destination_date" date,
  "at" timestamp with time zone DEFAULT now() NOT NULL,
  CONSTRAINT "planning_event_kind_check" CHECK ("kind" IN ('deferred', 'removed', 'carried_over', 'completed'))
);

--> statement-breakpoint
CREATE INDEX "planning_event_hub_date_idx" ON "public"."planning_event" USING btree ("hub_id", "date");

--> statement-breakpoint
CREATE INDEX "planning_event_hub_task_idx" ON "public"."planning_event" USING btree ("hub_id", "task_id");

--> statement-breakpoint
-- Backfill from review decisions about earlier unfinished work. Each decision settles one older
-- plan item, so the event belongs to that item's day. Ids are derived from the source row so a
-- rerun on a restored copy cannot duplicate them.
INSERT INTO "public"."planning_event" ("id", "hub_id", "user_id", "date", "task_id", "organization_id", "kind", "destination_date", "at")
SELECT
  upper(substr(md5('review:' || r."id"), 1, 26)),
  r."hub_id",
  h."user_id",
  i."date",
  i."ref_task_id",
  i."ref_organization_id",
  CASE r."decision"
    WHEN 'another' THEN 'deferred'
    WHEN 'today' THEN 'carried_over'
    WHEN 'backlog' THEN 'removed'
    ELSE 'completed'
  END,
  CASE WHEN r."decision" = 'another' THEN r."target_date" ELSE NULL END,
  r."reviewed_at"
FROM "public"."daily_plan_review" r
JOIN "public"."daily_plan_item" i ON i."id" = r."source_item_id"
JOIN "public"."hub" h ON h."id" = r."hub_id"
WHERE r."decision" IN ('another', 'today', 'backlog', 'done');

--> statement-breakpoint
-- Backfill removals from accepted history: a task in the original commitment that is absent from
-- the current accepted revision was removed during the day.
INSERT INTO "public"."planning_event" ("id", "hub_id", "user_id", "date", "task_id", "organization_id", "kind", "destination_date", "at")
SELECT
  upper(substr(md5('accepted:' || d."id" || ':' || (t.value ->> 'taskId')), 1, 26)),
  d."hub_id",
  h."user_id",
  d."date",
  t.value ->> 'taskId',
  t.value ->> 'organizationId',
  'removed',
  NULL,
  (d."accepted" -> 'current' ->> 'acceptedAt')::timestamptz
FROM "public"."daily_plan_day" d
JOIN "public"."hub" h ON h."id" = d."hub_id"
CROSS JOIN LATERAL jsonb_array_elements(d."accepted" -> 'original' -> 'snapshot' -> 'tasks') AS t(value)
WHERE d."accepted" IS NOT NULL
  AND NOT EXISTS (
    SELECT 1
    FROM jsonb_array_elements(d."accepted" -> 'current' -> 'snapshot' -> 'tasks') AS c(value)
    WHERE c.value ->> 'taskId' = t.value ->> 'taskId'
  );
