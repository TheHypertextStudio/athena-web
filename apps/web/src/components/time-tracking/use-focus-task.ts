'use client';

/**
 * Focused task data shared by the rail companion and immersive Focus mode.
 *
 * @remarks
 * Focus reads the task, its project name, and the owning team's workflow. Keeping this boundary smaller
 * than the full task-detail hook avoids loading rosters, comments, sessions, and activity into a
 * surface whose job is to protect attention.
 */
import type { TaskDetail } from '@docket/work/task-model';
import type { WorkflowState } from '@docket/work/workflow';

import { failureMessage } from '@/lib/failure-presentation';
import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, STALE, useApiQuery } from '@/lib/query';
import { taskDetailDef } from '@/lib/use-task-detail';

/** Minimal project reference attached to the focused task snapshot. */
export interface FocusTaskProject {
  id: string;
  name: string;
}

/** The small task snapshot Focus is allowed to render. */
export interface FocusTaskData {
  readonly task: TaskDetail | null;
  readonly workflowState: WorkflowState | null;
  readonly workflowStates: readonly WorkflowState[];
  readonly project: FocusTaskProject | null;
  readonly isPending: boolean;
  readonly error: string | null;
}

function useFocusProject(
  organizationId: string | null,
  task: TaskDetail | null,
): { id: string; name: string } | null {
  const projectId = task?.projectId;
  const projectQ = useApiQuery(
    apiQueryOptions(
      queryKeys.project(organizationId ?? '', projectId ?? ''),
      () =>
        api.v1.orgs[':orgId'].projects[':id'].$get({
          param: { orgId: organizationId ?? '', id: projectId ?? '' },
        }),
      'Could not load the project.',
      { enabled: Boolean(organizationId && projectId) },
    ),
  );
  return projectQ.data ? { id: projectQ.data.id, name: projectQ.data.name } : null;
}

/**
 * Read the active timer's anchored task and workflow label.
 *
 * @param organizationId - The task's owning workspace, or null for an unanchored session.
 * @param taskId - The anchored task, or null for an unanchored session.
 * @returns Focus-sized task context with loading and safe error state.
 */
export function useFocusTask(organizationId: string | null, taskId: string | null): FocusTaskData {
  const enabled = Boolean(organizationId && taskId);
  const taskQ = useApiQuery({
    ...taskDetailDef(organizationId ?? '', taskId ?? ''),
    enabled,
  });
  const task = taskQ.data ?? null;
  const teamId = task?.teamId ?? null;
  const teamQ = useApiQuery(
    apiQueryOptions(
      [...queryKeys.team(organizationId ?? '', teamId ?? ''), 'workflow'],
      () =>
        api.v1.orgs[':orgId'].teams[':teamId'].$get({
          param: { orgId: organizationId ?? '', teamId: teamId ?? '' },
        }),
      'Could not load the workflow.',
      { enabled: Boolean(organizationId && teamId), staleTime: STALE.static },
    ),
  );

  const project = useFocusProject(organizationId, task);

  return {
    task,
    project,
    workflowState: teamQ.data?.workflowStates.find((state) => state.key === task?.state) ?? null,
    workflowStates: teamQ.data?.workflowStates ?? [],
    isPending: enabled && (taskQ.isPending || (Boolean(teamId) && teamQ.isPending)),
    error: taskQ.isError
      ? failureMessage(taskQ.error, 'Could not load task details.')
      : teamQ.isError
        ? failureMessage(teamQ.error, 'Could not load the workflow.')
        : null,
  };
}
