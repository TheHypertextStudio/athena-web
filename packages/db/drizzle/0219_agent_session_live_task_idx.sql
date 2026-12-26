CREATE INDEX IF NOT EXISTS "agent_session_live_task_idx" ON "public"."agent_session" ("task_id", "created_at")
WHERE
  "task_id" IS NOT NULL
  AND "status" IN (
    'pending',
    'running',
    'awaiting_input',
    'awaiting_approval',
    'failed'
  );
