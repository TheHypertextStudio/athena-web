/**
 * Async fetcher that composes the full project-detail payload from the typed RPC surface.
 *
 * @remarks
 * Runs 13 parallel API requests (projects, progress, tasks, milestones, members, agents, sessions,
 * programs, initiatives, roles, project rollup, display metadata, and labels). The rollup read
 * supplies task-to-milestone links, initiative ids, labels, and recent agent activity without
 * per-task or per-session waterfall lookups. Returns an {@link RpcResponse}-shaped result so it
 * can be passed directly to {@link useApiQuery}. Sub-reads degrade to benign defaults so the
 * screen still renders when optional data is unavailable.
 */
import type { AgentOut, AgentSessionOut, SessionActivityOut } from '@docket/athena/agent-contract';
import type { EntityDisplayOut } from '@docket/work/entity-display-contract';
import type { InitiativeOut } from '@docket/work/initiative-contract';
import type { LabelOut } from '@docket/work/label-contract';
import type { MemberOut } from '@docket/identity-access/member-contract';
import type { MilestoneOut } from '@docket/work/milestone-contract';
import type { ProjectOut, ProjectProgress } from './contracts/project';
import type { ProgramOut } from '@docket/work/program-contract';
import type { RoleOut } from './contracts/role';
import type { TaskOut } from '@docket/work/task-model';
import { defaultEntityDisplay } from '@docket/work/entity-display-contract';
import { ProjectSubjectRef } from '@docket/work/subject-ref-contract';

import type { AgentHere } from '@/components/project-detail/agents-strip';
import type { AgentActivityEntry } from '@/components/project-detail/agent-activity-feed';
import type { MilestoneTask } from '@/components/project-detail/milestone-tasks';
import {
  type ActorDirectory,
  buildActorDirectory,
} from '@/components/project-detail/actor-directory';
import { api } from './api';
import {
  fetchAllAgents,
  fetchAllInitiatives,
  fetchAllLabels,
  fetchAllMembers,
  fetchAllMilestones,
  fetchAllPrograms,
  fetchAllProjects,
  fetchAllRoles,
  fetchAllSessions,
  fetchAllTasks,
} from './org-collection-pages';
import { type RpcResponse, apiQueryOptions, queryKeys, rpcErrorResponse } from './query';

/** The composite project-detail payload assembled from the typed RPC surface. */
export interface ProjectDetailData {
  readonly project: ProjectOut | null;
  readonly display: EntityDisplayOut;
  readonly progress: ProjectProgress | null;
  readonly milestones: readonly MilestoneOut[];
  readonly milestoneTasks: readonly MilestoneTask[];
  readonly agentsHere: readonly AgentHere[];
  readonly agentActivity: readonly AgentActivityEntry[];
  readonly resolveActor: ActorDirectory;
  readonly members: readonly MemberOut[];
  readonly roles: readonly RoleOut[];
  readonly programs: readonly ProgramOut[];
  readonly initiatives: readonly InitiativeOut[];
  readonly initiativeIds: readonly string[];
  readonly labels: readonly LabelOut[];
  readonly availableLabels: readonly LabelOut[];
}

/**
 * Typed query definition for the project detail — the single source the detail page reads with and
 * portfolio rows prefetch on hover, so they share one cache entry under `queryKeys.project`.
 *
 * @param orgId - The active org.
 * @param projectId - The project to load.
 * @param fallbackMessage - Shown if the composite read fails.
 */
export function projectDetailDef(
  orgId: string,
  projectId: string,
  fallbackMessage = 'Could not load this project.',
) {
  return apiQueryOptions(
    queryKeys.project(orgId, projectId),
    fetchProjectDetail(orgId, projectId),
    fallbackMessage,
  );
}

/**
 * Build the composite project-detail fetcher as a thunk for {@link useApiQuery}.
 *
 * @param orgId - The active organization id.
 * @param projectId - The project being viewed.
 */
export function fetchProjectDetail(
  orgId: string,
  projectId: string,
): () => Promise<RpcResponse<ProjectDetailData>> {
  return async () => {
    const responses = await fetchProjectDetailResponses(orgId, projectId);
    if (!responses.projectsRes.ok) {
      return rpcErrorResponse<ProjectDetailData>(responses.projectsRes);
    }

    const { items: projectItems } = await responses.projectsRes.json();
    const project = projectItems.find((item) => item.id === projectId) ?? null;
    const display = await readOrFallback(
      responses.displayRes,
      defaultEntityDisplay('project', projectId),
    );
    const progress = await readOrFallback(responses.progressRes, null);
    const rollup = await readOrFallback(responses.rollupRes, null);

    const [
      members,
      agents,
      roles,
      programs,
      initiatives,
      milestones,
      allTasks,
      sessions,
      allLabels,
    ] = await Promise.all([
      readListItems<MemberOut>(responses.membersRes),
      readListItems<AgentOut>(responses.agentsRes),
      readListItems<RoleOut>(responses.rolesRes),
      readListItems<ProgramOut>(responses.programsRes),
      readListItems<InitiativeOut>(responses.initiativesRes),
      readListItems<MilestoneOut>(responses.milestonesRes),
      readListItems<TaskOut>(responses.tasksRes),
      readListItems<AgentSessionOut>(responses.sessionsRes),
      readListItems<LabelOut>(responses.labelsRes),
    ]);

    const directory = buildActorDirectory({
      members: members.map((m) => ({ actorId: m.actorId, displayName: m.displayName })),
      agents: agents.map((a) => ({ actorId: a.actorId, name: `Agent ${a.actorId.slice(0, 6)}` })),
    });
    const agentActorByAgentId = new Map(agents.map((a) => [a.id, a.actorId]));
    const projectTasks = allTasks.filter((task) => task.projectId === projectId);

    const data: ProjectDetailData = {
      project,
      display,
      progress,
      milestones,
      milestoneTasks: buildMilestoneTasks(projectTasks, rollup?.taskMilestones ?? []),
      agentsHere: buildAgentsHere(sessions, projectTasks, directory, agentActorByAgentId),
      agentActivity: buildAgentActivity(
        rollup?.recentActivity ?? [],
        directory,
        agentActorByAgentId,
      ),
      resolveActor: directory,
      members,
      roles,
      programs,
      initiatives,
      initiativeIds: rollup?.initiativeIds ?? [],
      labels: rollup?.labels ?? [],
      availableLabels: allLabels.filter((item) => item.teamId == null),
    };
    return { ok: true, status: responses.projectsRes.status, json: () => Promise.resolve(data) };
  };
}

interface ListPayload<T> {
  readonly items: readonly T[];
}

interface OptionalListResponse<T> {
  readonly ok: boolean;
  readonly json: () => Promise<ListPayload<T>>;
}

interface OptionalJsonResponse<T> {
  readonly ok: boolean;
  readonly json: () => Promise<T>;
}

interface TaskMilestoneLink {
  readonly taskId: string;
  readonly milestoneId: string | null;
}

interface RollupActivityItem extends Pick<
  SessionActivityOut,
  'id' | 'type' | 'body' | 'createdAt'
> {
  readonly agentId: string;
}

function fetchProjectDetailResponses(orgId: string, projectId: string) {
  const subject = ProjectSubjectRef.parse({ subjectType: 'project', subjectId: projectId });
  return Promise.all([
    fetchAllProjects(api, orgId),
    api.v1.orgs[':orgId'].projects[':id'].progress.$get({ param: { orgId, id: projectId } }),
    fetchAllTasks(api, orgId),
    fetchAllMilestones(api, orgId, projectId),
    fetchAllMembers(api, orgId),
    fetchAllAgents(api, orgId),
    fetchAllSessions(api, orgId),
    fetchAllPrograms(api, orgId),
    fetchAllInitiatives(api, orgId),
    fetchAllRoles(api, orgId),
    api.v1.orgs[':orgId'].projects[':id'].rollup.$get({ param: { orgId, id: projectId } }),
    api.v1.orgs[':orgId'].display[':subjectType'][':subjectId'].$get({
      param: { orgId, ...subject },
    }),
    fetchAllLabels(api, orgId),
  ]).then(
    ([
      projectsRes,
      progressRes,
      tasksRes,
      milestonesRes,
      membersRes,
      agentsRes,
      sessionsRes,
      programsRes,
      initiativesRes,
      rolesRes,
      rollupRes,
      displayRes,
      labelsRes,
    ]) => ({
      projectsRes,
      progressRes,
      tasksRes,
      milestonesRes,
      membersRes,
      agentsRes,
      sessionsRes,
      programsRes,
      initiativesRes,
      rolesRes,
      rollupRes,
      displayRes,
      labelsRes,
    }),
  );
}

async function readOrFallback<T>(res: OptionalJsonResponse<T>, fallback: T): Promise<T> {
  return res.ok ? await res.json() : fallback;
}

async function readListItems<T>(res: OptionalListResponse<T>): Promise<T[]> {
  return res.ok ? [...(await res.json()).items] : [];
}

function buildMilestoneTasks(
  projectTasks: readonly TaskOut[],
  taskMilestones: readonly TaskMilestoneLink[],
): readonly MilestoneTask[] {
  const milestoneByTaskId = new Map<string, string | null>(
    taskMilestones.map((link) => [link.taskId, link.milestoneId]),
  );
  return projectTasks.map((task) => ({
    task,
    milestoneId: milestoneByTaskId.get(task.id) ?? null,
  }));
}

function buildAgentsHere(
  sessions: readonly AgentSessionOut[],
  projectTasks: readonly TaskOut[],
  directory: ActorDirectory,
  agentActorByAgentId: ReadonlyMap<string, string>,
): readonly AgentHere[] {
  const projectTaskIds = new Set<string>(projectTasks.map((task) => task.id));
  const projectTaskTitle = new Map<string, string>(
    projectTasks.map((task) => [task.id, task.title]),
  );
  const matching = sessions.filter(
    (
      session,
    ): session is Extract<AgentSessionOut, { executorKind: 'registered_agent' }> & {
      taskId: string;
    } =>
      session.executorKind === 'registered_agent' &&
      typeof session.taskId === 'string' &&
      projectTaskIds.has(session.taskId),
  );
  return matching.map((session) => ({
    sessionId: session.id,
    agentName: directory(agentActorByAgentId.get(session.agentId) ?? null).name,
    taskTitle: projectTaskTitle.get(session.taskId) ?? 'a task',
    status: session.status,
  }));
}

function buildAgentActivity(
  recentActivity: readonly RollupActivityItem[],
  directory: ActorDirectory,
  agentActorByAgentId: ReadonlyMap<string, string>,
): readonly AgentActivityEntry[] {
  return recentActivity.map((entry) => ({
    id: entry.id,
    agentName: directory(agentActorByAgentId.get(entry.agentId) ?? null).name,
    type: entry.type,
    summary: activitySummary(entry),
    createdAt: entry.createdAt,
  }));
}

function activitySummary(activity: Pick<SessionActivityOut, 'type' | 'body'>): string {
  const body = activity.body;
  const action = body['action'];
  if (action && typeof action === 'object' && 'summary' in action) {
    const summary = (action as { summary?: unknown }).summary;
    if (typeof summary === 'string') return summary;
  }
  const text = body['text'];
  if (typeof text === 'string') return text;
  return activity.type;
}
