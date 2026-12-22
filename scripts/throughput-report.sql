-- How fast work enters and leaves Docket, over the last 30 days. Read-only; returns counts and
-- medians, never titles or names.
--
--   psql "$DATABASE_URL" -X -f scripts/throughput-report.sql
--
-- An hour counts as active when at least one task was created or finished in it. "Agent" means the
-- change that created or finished the task ran as a registered agent, or came through an MCP client
-- or an Athena session acting for a person; everything else is "human".
begin transaction read only;

with bounds as (
  select now() - interval '30 days' as since
),
recorded as (
  -- Changes made through MCP or Athena. The web app does not write change sets.
  select entry.entity_id as task_id, entry.op::text as op, change.created_at,
    entry.after ? 'completedAt' and entry.after ->> 'completedAt' is not null as finished
  from change_set_entry entry
  join change_set change on change.id = entry.change_set_id
  cross join bounds
  where entry.entity_kind = 'task' and change.created_at >= bounds.since
),
created as (
  select task.id, task.created_at,
    case when creator.kind = 'agent'
      or exists (select 1 from recorded where recorded.task_id = task.id and recorded.op = 'create')
      then 'agent' else 'human' end as by
  from task
  left join actor creator on creator.id = task.created_by
  cross join bounds
  where task.created_at >= bounds.since
),
finished as (
  select task.id, task.completed_at,
    case when exists (
        select 1 from work_claim claim where claim.task_id = task.id and claim.outcome = 'done')
      or exists (select 1 from recorded where recorded.task_id = task.id and recorded.finished)
      then 'agent' else 'human' end as by
  from task
  cross join bounds
  where task.completed_at >= bounds.since
),
flow as (
  select 'created' as step, by, created_at as at from created
  union all
  select 'finished', by, completed_at from finished
)
select step, by, count(*) as tasks,
  count(distinct date_trunc('hour', at)) as active_hours,
  round(count(*) / 720.0, 3) as per_hour,
  round(count(*)::numeric / count(distinct date_trunc('hour', at)), 1) as per_active_hour
from flow
group by step, by
order by step, by;

-- From created to the first sign of work: a claim, an agent session, a finish or a cancel.
with first_action as (
  select task.id, task.created_at,
    least(
      (select min(claimed_at) at time zone 'UTC' from work_claim where task_id = task.id),
      (select min(created_at) from agent_session where task_id = task.id),
      task.completed_at,
      task.canceled_at
    ) as acted_at
  from task
  where task.created_at >= now() - interval '30 days'
)
select count(*) as tasks, count(acted_at) as acted_on,
  percentile_cont(0.5) within group (order by extract(epoch from acted_at - created_at) / 3600)
    filter (where acted_at is not null) as median_hours_to_first_action
from first_action;

-- Time a person took to clear what was waiting for them, and what is still waiting.
with waits as (
  select 'question' as kind, created_at as asked_at, settled_at as cleared_at
  from agent_elicitation
  union all
  select 'approval', created_at,
    case when approval_status::text = 'proposed' then null else updated_at end
  from session_activity
  where approval_status is not null
  union all
  select 'review', claim.released_at at time zone 'UTC', coalesce(task.completed_at, task.canceled_at)
  from work_claim claim
  join task on task.id = claim.task_id
  where claim.outcome = 'needs_review'
)
select kind, count(*) as asked, count(*) - count(cleared_at) as still_waiting,
  percentile_cont(0.5) within group (order by extract(epoch from cleared_at - asked_at) / 3600)
    filter (where cleared_at is not null) as median_hours_waiting
from waits
where asked_at >= now() - interval '30 days'
group by kind
order by kind;

-- What an agent asking for work could be given today.
select count(*) as open_tasks,
  count(*) filter (where delegate_id is not null) as delegated,
  count(*) filter (where exists (
    select 1 from task_label join label on label.id = task_label.label_id
    where task_label.task_id = task.id and label.name = 'agent-ready')) as agent_ready,
  count(*) filter (where assignee_id is null and delegate_id is null) as nobody
from task
where archived_at is null and completed_at is null and canceled_at is null;

rollback;
