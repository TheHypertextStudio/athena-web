'use client';

/**
 * The Program page's Work tab — this Program's tasks through the same Filter/Display list-view
 * stack every other roster in the app uses, grouped by project by default.
 *
 * @remarks
 * Replaces the bespoke {@link "@/components/programs/work-board" | WorkBoard}, which rendered a
 * fixed cycle→project grouping with no filter or sort controls — the one roster in the app that
 * didn't share the {@link FilterToolbar} + {@link useViewState} + {@link applyView} engine.
 * Composed the same way {@link "@/app/(app)/orgs/[orgId]/tasks/org-tasks-client" | the workspace
 * Tasks roster} is, just scoped to one Program's tasks (`GET /tasks?programId=`) instead of every
 * task in the org, and defaulting the URL-persisted grouping to `project` on first load — a
 * viewer can still switch or clear it from the Display menu like anywhere else.
 *
 * One deliberate behavior change from the old board: there is no more inline "add a task to this
 * cycle" row, because the shared list view has no cycle grouping in its field catalog. Creating
 * work still goes through the normal "New task" composer elsewhere in the app.
 */
import type { MemberOut } from '@docket/identity-access/member-contract';
import type { ProjectOut } from '../../lib/contracts/project';
import { EmptyState } from '@docket/ui/components';
import { useVocabulary } from '@docket/ui/hooks';
import { ListChecks } from '@docket/ui/icons';
import { Skeleton } from '@docket/ui/primitives';
import { type JSX, useEffect, useMemo, useRef } from 'react';

import { QueryLoadFailure } from '@/components/feedback';
import { applyView } from '@/components/views/apply-view';
import { resolveRelationLabel, type FieldOption } from '@/components/views/field-catalog';
import { FilterToolbar } from '@/components/views/filter-toolbar';
import { useStatusRegistry } from '@/components/statuses/status-registry';
import { buildTaskCatalog } from '@/components/views/task-catalog';
import { buildTaskColumns, TaskTable } from '@/components/views/task-table';
import { useViewState } from '@/components/views/use-view-state';
import { api } from '@/lib/api';
import {
  fetchAllAgents,
  fetchAllCycles,
  fetchAllMembers,
  fetchAllPrograms,
  fetchAllProjects,
  fetchAllRoles,
  fetchAllTasks,
} from '@/lib/org-collection-pages';
import { ProgramInlineRepeats } from './program-inline-repeats';
import { apiQueryOptions, queryKeys, STALE, useApiListQuery } from '@/lib/query';
import { useOrgCapability } from '@/lib/use-org-capability';
import { useRenameTask } from '@/lib/use-rename-task';
import { openTaskRecord } from '@/lib/local-first-navigation';

/** Props for {@link ProgramWorkView}. */
export interface ProgramWorkViewProps {
  orgId: string;
  programId: string;
  /** Display name of the owning Program (used by the inline repeat editor). */
  programName?: string;
  /** Whether the viewer holds `manage` on this Program (enables adding/editing repeats). */
  canManage?: boolean;
}

function useProgramWorkRosters(orgId: string, programId: string) {
  const taskKey = useMemo(
    () => [...queryKeys.program(orgId, programId), 'tasks'] as const,
    [orgId, programId],
  );
  const tasksQ = useApiListQuery(
    apiQueryOptions(
      taskKey,
      () => fetchAllTasks(api, orgId, { programId }),
      "Could not load this program's work.",
    ),
  );
  const membersQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.members(orgId),
      () => fetchAllMembers(api, orgId),
      'Could not load members.',
      { staleTime: STALE.static },
    ),
  );
  const projectsQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.projects(orgId),
      () => fetchAllProjects(api, orgId),
      'Could not load projects.',
      { staleTime: STALE.static },
    ),
  );
  const programsQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.programs(orgId),
      () => fetchAllPrograms(api, orgId),
      'Could not load programs.',
      { staleTime: STALE.static },
    ),
  );
  const rolesQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.roles(orgId),
      () => fetchAllRoles(api, orgId),
      'Could not load roles.',
      { staleTime: STALE.static },
    ),
  );
  const agentsQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.agents(orgId),
      () => fetchAllAgents(api, orgId),
      'Could not load agents.',
      { staleTime: STALE.static },
    ),
  );
  const cyclesQ = useApiListQuery(
    apiQueryOptions(
      queryKeys.cycles(orgId),
      () => fetchAllCycles(api, orgId),
      'Could not load cycles.',
      { staleTime: STALE.static },
    ),
  );
  return { taskKey, tasksQ, membersQ, projectsQ, programsQ, rolesQ, agentsQ, cyclesQ };
}

/** This Program's task roster, filterable and groupable like every other list in the app. */
export function ProgramWorkView({
  orgId,
  programId,
  programName = '',
  canManage = false,
}: ProgramWorkViewProps): JSX.Element {
  const projectNoun = useVocabulary('project');
  const programNoun = useVocabulary('program');
  const cycleNoun = useVocabulary('cycle');
  const taskPluralNoun = useVocabulary('task', { plural: true });
  const { state, setFilters, setGroupBy, setSort } = useViewState();
  const { taskKey, tasksQ, membersQ, projectsQ, programsQ, rolesQ, agentsQ, cyclesQ } =
    useProgramWorkRosters(orgId, programId);

  const tasks = useMemo(() => tasksQ.data?.items ?? [], [tasksQ.data]);
  const members = useMemo(() => membersQ.data?.items ?? [], [membersQ.data]);
  const projects = useMemo<readonly ProjectOut[]>(
    () => projectsQ.data?.items ?? [],
    [projectsQ.data],
  );
  const programs = useMemo(() => programsQ.data?.items ?? [], [programsQ.data]);
  const roles = useMemo(() => rolesQ.data?.items ?? [], [rolesQ.data]);
  const agents = useMemo(() => agentsQ.data?.items ?? [], [agentsQ.data]);
  const cycles = useMemo(() => cyclesQ.data?.items ?? [], [cyclesQ.data]);

  const canEdit = useOrgCapability(members, roles, 'contribute');
  const renameTask = useRenameTask(orgId, [taskKey]);

  const memberById = useMemo(
    () => new Map<string, MemberOut>(members.map((member) => [member.actorId, member])),
    [members],
  );
  const projectNameById = useMemo(
    () => new Map<string, string>(projects.map((project) => [project.id, project.name])),
    [projects],
  );
  const programNameById = useMemo(
    () => new Map<string, string>(programs.map((program) => [program.id, program.name])),
    [programs],
  );
  const agentActorIds = useMemo(
    () => new Set<string>(agents.map((agent) => agent.actorId)),
    [agents],
  );
  const cycleNameById = useMemo(
    () => new Map<string, string>(cycles.map((cycle) => [cycle.id, cycle.displayName])),
    [cycles],
  );

  const statuses = useStatusRegistry().statusesFor('task');

  const catalog = useMemo(
    () =>
      buildTaskCatalog({
        statuses,
        projectLabel: projectNoun,
        programLabel: programNoun,
        resolveProject: (id) =>
          resolveRelationLabel(id, projectsQ.isPending, (i) => projectNameById.get(i)),
        resolveProgram: (id) =>
          resolveRelationLabel(id, programsQ.isPending, (i) => programNameById.get(i)),
        resolveAssignee: (id) =>
          resolveRelationLabel(id, membersQ.isPending || agentsQ.isPending, (i) => {
            const displayName = memberById.get(i)?.displayName;
            if (displayName) return displayName;
            return agentActorIds.has(i) ? 'Agent' : undefined;
          }),
        assigneeOptions: (): readonly FieldOption[] =>
          members.map((member) => ({ value: member.actorId, label: member.displayName })),
        projectOptions: (): readonly FieldOption[] =>
          projects.map((project) => ({ value: project.id, label: project.name })),
        programOptions: (): readonly FieldOption[] =>
          programs.map((program) => ({ value: program.id, label: program.name })),
        cycleLabel: cycleNoun,
        resolveCycle: (id) =>
          resolveRelationLabel(id, cyclesQ.isPending, (i) => cycleNameById.get(i)),
        cycleOptions: (): readonly FieldOption[] =>
          cycles.map((cycle) => ({ value: cycle.id, label: cycle.displayName })),
        tasks,
      }),
    [
      statuses,
      tasks,
      agentActorIds,
      agentsQ.isPending,
      cycleNameById,
      cycleNoun,
      cycles,
      cyclesQ.isPending,
      memberById,
      members,
      membersQ.isPending,
      programNameById,
      programNoun,
      programs,
      programsQ.isPending,
      projectNameById,
      projectNoun,
      projects,
      projectsQ.isPending,
    ],
  );

  // Default the URL-persisted grouping to "project" the first time this tab mounts, so it reads
  // as "this program's work, by project" out of the box — the Display menu still lets a viewer
  // switch or clear it, same as any other roster.
  const defaultedGroupBy = useRef(false);
  useEffect(() => {
    if (defaultedGroupBy.current) return;
    defaultedGroupBy.current = true;
    if (state.groupBy === null) setGroupBy({ field: 'project' });
  }, [state.groupBy, setGroupBy]);

  const applied = useMemo(() => applyView(tasks, state, catalog), [catalog, state, tasks]);

  const columns = useMemo(
    () =>
      buildTaskColumns({
        catalog,
        statuses,
        resolveActor: (actorId) => {
          const member = memberById.get(actorId);
          return member
            ? { name: member.displayName, kind: 'human' as const, avatarUrl: member.avatar }
            : { name: 'Someone', kind: 'human' as const };
        },
        canEdit,
        canEstimate: canEdit,
        onRename: renameTask,
        onOpen: openTaskRecord,
      }),
    [canEdit, catalog, statuses, memberById, orgId, renameTask],
  );

  if (tasksQ.isPending) {
    // placeholder: the tasks belonging to this program's projects.
    return (
      <div className="space-y-2">
        {Array.from({ length: 6 }, (_, index) => (
          <Skeleton key={index} className="h-9 w-full" />
        ))}
      </div>
    );
  }

  if (tasksQ.isError) {
    return <QueryLoadFailure title="This program's work" query={tasksQ} />;
  }

  return (
    <div className="flex flex-col gap-4">
      {tasks.length > 0 ? (
        <FilterToolbar
          catalog={catalog}
          state={state}
          onFiltersChange={setFilters}
          onGroupByChange={setGroupBy}
          onSortChange={setSort}
        />
      ) : null}

      {tasks.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="No work yet"
          body="Tasks filed under this program, or under a project in the program, will show up here."
        />
      ) : applied.rows.length === 0 ? (
        <EmptyState
          icon={ListChecks}
          title="No matching tasks"
          body="Adjust the current filters to see more work."
        />
      ) : (
        <TaskTable
          columns={columns}
          {...(applied.groups ? { groups: applied.groups } : { tasks: applied.rows })}
          taskHref={(task) => `/orgs/${orgId}/tasks/${task.id}`}
          label="Work"
          bleed
        />
      )}

      {programName ? (
        <ProgramInlineRepeats
          orgId={orgId}
          programId={programId}
          programName={programName}
          kind="task"
          pluralNoun={taskPluralNoun.toLowerCase()}
          canEdit={canManage}
        />
      ) : null}
    </div>
  );
}
