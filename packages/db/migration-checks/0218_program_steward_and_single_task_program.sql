-- 0218 clears a task's own Program when the task is in a project, because the project's Program is
-- the one that counts. A task only loses information when the two were different.
select
  count(*)::int as tasks_with_own_program_in_a_project,
  count(*) filter (where p.program_id = t.program_id)::int as same_program_as_the_project,
  count(*) filter (where p.program_id is null)::int as project_has_no_program,
  count(*) filter (where p.program_id <> t.program_id)::int as project_has_a_different_program
from public.task t
join public.project p on p.id = t.project_id
where t.program_id is not null;
