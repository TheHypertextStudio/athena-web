-- Names are schema-qualified: 0194 sets a LOCAL search_path of pg_catalog first, and drizzle
-- runs pending migrations in one transaction.
-- Expand `planning_event.kind` so `plan_day` records `added`, `reopened`, and `timeboxed` edits.
ALTER TABLE "public"."planning_event"
DROP CONSTRAINT "planning_event_kind_check";

--> statement-breakpoint
ALTER TABLE "public"."planning_event"
ADD CONSTRAINT "planning_event_kind_check" CHECK (
  "kind" IN (
    'deferred',
    'removed',
    'carried_over',
    'completed',
    'added',
    'reopened',
    'timeboxed'
  )
);
