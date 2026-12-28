/**
 * Fill a fresh throwaway account with the fictional Northline workspace that captures and flows
 * show.
 *
 * @remarks
 * {@link file://../collateral-seed.ts} describes the workspace and why each step exists.
 */
import { randomUUID } from 'node:crypto';

import { assertLocalAuditOrigins } from '../../helpers/mobile-audit-fixture';
import {
  ACCOUNT_NAME,
  ATHENA_REQUESTS,
  ATHENA_WORK,
  type AthenaRequest,
  DAY_BLOCKS,
  DAY_FINISH,
  DAY_START,
  type Glyph,
  HISTORY_END,
  HISTORY_START,
  HUB_DATE,
  HUB_TIMEZONE,
  type LabelKey,
  LABELS,
  OUTCOME_SUMMARY,
  OUTCOME_TITLE,
  PEOPLE,
  type PersonKey,
  PROGRAMS,
  PROJECT_COMMENTS,
  TASK_DETAILS,
  type TaskSeed,
  WORKSPACE_NAME,
} from './content';
import {
  activateDocketPro,
  type Api,
  apiClient,
  idOf,
  localInstant,
  minutesBetween,
} from './local-api';
import { OTHER_PROJECTS, PLAN_PROJECTS } from './projects';

interface EntityIdRef {
  readonly id: string;
}

interface OrgCreated {
  readonly organization: EntityIdRef;
  readonly defaultTeam: EntityIdRef;
  readonly ownerActorId: string;
}

interface PlanDocumentNode {
  readonly ref: string;
}

interface PlanDocumentRef {
  readonly nodes: readonly PlanDocumentNode[];
}

interface PlanOut {
  readonly id: string;
  readonly revision: number;
  readonly document: PlanDocumentRef;
}

/** What every seeding step shares once the workspace exists. */
interface Seeding {
  readonly api: Api;
  readonly orgId: string;
  readonly teamId: string;
  readonly actors: Readonly<Record<PersonKey, string>>;
  /** Created record ids by seed ref: tasks, projects, programs, and labels alike. */
  readonly ids: Map<string, string>;
}

function log(message: string): void {
  console.error(`[collateral-seed] ${message}`);
}

/** Rename the account, pin the Hub's timezone, and create the paid workspace with its people. */
async function createWorkspace(api: Api, apiOrigin: string): Promise<Seeding> {
  const orgs = await api<{ items: { name: string }[] }>('GET', '/orgs');
  if (orgs.items.some((org) => org.name === WORKSPACE_NAME)) {
    throw new Error(
      `This account already has a ${WORKSPACE_NAME} workspace. Create a fresh session with dev-session.ts.`,
    );
  }
  log(`renaming the account to ${ACCOUNT_NAME} and setting the Hub to ${HUB_TIMEZONE}`);
  await api('PATCH', '/me/account/profile', { name: ACCOUNT_NAME });
  await api('PATCH', '/hub/preferences', { timezone: HUB_TIMEZONE });

  log(`creating the ${WORKSPACE_NAME} workspace and its people`);
  const created = await api<OrgCreated>('POST', '/orgs', {
    name: WORKSPACE_NAME,
    // The API stops numbering a taken address after 12 workspaces of one name.
    slug: `northline-${randomUUID().slice(0, 8)}`,
    purpose: 'Northline makes scheduling software for small service teams.',
    vocabulary: 'startup',
    isPersonal: false,
  });
  const orgId = created.organization.id;
  await activateDocketPro(api, apiOrigin, orgId);
  const actors: Record<string, string> = { jordan: created.ownerActorId };
  for (const [key, displayName, title] of PEOPLE) {
    const member = await api<{ actorId: string }>('POST', `/orgs/${orgId}/members`, {
      displayName,
      title,
      affiliation: WORKSPACE_NAME,
    });
    actors[key] = member.actorId;
  }
  return {
    api,
    orgId,
    teamId: created.defaultTeam.id,
    actors: actors as Record<PersonKey, string>,
    ids: new Map(),
  };
}

/** Create the workspace's colored labels and its three programs. */
async function addLabelsAndPrograms({ api, orgId, actors, ids }: Seeding): Promise<void> {
  log('creating labels and programs');
  for (const [key, name, color] of LABELS) {
    const label = await api<{ id: string }>('POST', `/orgs/${orgId}/labels`, { name, color });
    ids.set(`label:${key}`, label.id);
  }
  for (const [key, name, summary, owner, glyph] of PROGRAMS) {
    const program = await api<{ id: string }>('POST', `/orgs/${orgId}/programs`, {
      name,
      summary,
      ownerId: actors[owner],
      status: 'active',
    });
    ids.set(`program:${key}`, program.id);
    await setGlyph(api, orgId, 'program', program.id, glyph);
  }
}

function labelIds(ids: ReadonlyMap<string, string>, keys: readonly LabelKey[] = []): string[] {
  return keys.map((key) => idOf(ids, `label:${key}`));
}

/** Give one record its icon and color, as the icon picker on its page would. */
async function setGlyph(
  api: Api,
  orgId: string,
  subjectType: 'initiative' | 'program' | 'project' | 'task',
  subjectId: string,
  [name, colorKey]: Glyph,
): Promise<void> {
  await api('PUT', `/orgs/${orgId}/display/${subjectType}/${subjectId}`, {
    glyph: { kind: 'symbol', name },
    colorKey,
    customColor: null,
  });
}

/** The outcome, its projects, and their tasks as one batch of canvas operations. */
function planOps({ actors, teamId, ids }: Seeding): readonly Record<string, unknown>[] {
  const node = (ref: string, kind: string, parentRef: string | null, fields: object) => ({
    op: 'upsert_node',
    node: { ref, kind, parentRef, fields },
  });
  const ops: Record<string, unknown>[] = [
    node('outcome', 'initiative', null, {
      title: OUTCOME_TITLE,
      summary: OUTCOME_SUMMARY,
      description: `${OUTCOME_SUMMARY}\n\nWe are done when a ten-person team can start a Pro trial, invite colleagues, pay by card, and export their work without talking to us.`,
      ownerId: actors.robin,
      status: 'active',
      health: 'on_track',
      targetDate: '2026-02-13',
    }),
  ];
  for (const project of PLAN_PROJECTS) {
    ops.push(
      node(project.ref, 'project', 'outcome', {
        title: project.title,
        summary: project.summary,
        leadId: actors[project.lead],
        teamId,
        status: project.status,
        ...(project.health === null ? {} : { health: project.health }),
        priority: project.priority,
        startDate: project.startDate,
        targetDate: project.targetDate,
        labelIds: labelIds(ids, project.labels),
      }),
    );
    for (const [ref, title, assignee, status, priority, dueDate] of project.tasks) {
      const detail = TASK_DETAILS[ref];
      ops.push(
        node(ref, 'task', project.ref, {
          title,
          assigneeId: actors[assignee],
          teamId,
          status,
          priority,
          dueDate,
          labelIds: labelIds(ids, detail?.labels),
          ...(detail?.description ? { description: detail.description } : {}),
        }),
      );
    }
  }
  ops.push({ op: 'add_edge', fromRef: 'team-subs', toRef: 'proration' });
  return ops;
}

/** Draft the outcome plan on the canvas and confirm every node into real work. */
async function buildOutcomePlan(seeding: Seeding): Promise<string> {
  const { api, orgId, ids } = seeding;
  log('drafting and confirming the outcome plan');
  const plan = await api<PlanOut>('POST', '/me/plans', {
    organizationId: orgId,
    title: OUTCOME_TITLE,
  });
  const drafted = await api<PlanOut>('PATCH', `/me/plans/${plan.id}`, {
    revision: plan.revision,
    ops: planOps(seeding),
  });
  const committed = await api<{ placed: { ref: string; id: string }[] }>(
    'POST',
    `/me/plans/${plan.id}/commit`,
    { refs: drafted.document.nodes.map((node) => node.ref) },
  );
  for (const placed of committed.placed) ids.set(placed.ref, placed.id);
  await setGlyph(seeding.api, orgId, 'initiative', idOf(ids, 'outcome'), ['flag', 'purple']);

  // Plan confirmation drops a project's start date and program, a plan task node accepts no
  // one-line summary, and a confirmed node's labels are not guaranteed to carry over, so all of
  // them are written onto the confirmed records afterwards.
  for (const project of PLAN_PROJECTS) {
    await api('PATCH', `/orgs/${orgId}/projects/${idOf(ids, project.ref)}`, {
      startDate: project.startDate,
      targetDate: project.targetDate,
      status: project.status,
      health: project.health,
      programId: idOf(ids, `program:${project.program}`),
      labelIds: labelIds(ids, project.labels),
    });
    for (const [ref] of project.tasks) {
      const detail = TASK_DETAILS[ref];
      if (!detail?.labels && !detail?.summary) continue;
      await api('PATCH', `/orgs/${orgId}/tasks/${idOf(ids, ref)}`, {
        ...(detail.summary ? { summary: detail.summary } : {}),
        ...(detail.labels ? { labels: labelIds(ids, detail.labels) } : {}),
      });
    }
  }
  return plan.id;
}

/** Add the projects outside the plan, and block Jordan's release notes on the CSV export. */
async function addOtherWork({ api, orgId, teamId, actors, ids }: Seeding): Promise<void> {
  log('adding the projects outside the plan');
  for (const project of OTHER_PROJECTS) {
    const row = await api<{ id: string }>('POST', `/orgs/${orgId}/projects`, {
      name: project.title,
      summary: project.summary,
      teamId,
      leadId: actors[project.lead],
      programId: idOf(ids, `program:${project.program}`),
      status: project.status,
      health: project.health,
      priority: project.priority,
      startDate: project.startDate,
      targetDate: project.targetDate,
      labelIds: labelIds(ids, project.labels),
    });
    ids.set(project.ref, row.id);
    for (const [ref, title, assignee, state, priority, dueDate] of project.tasks) {
      const detail = TASK_DETAILS[ref];
      const task = await api<{ id: string }>('POST', `/orgs/${orgId}/tasks`, {
        title,
        teamId,
        projectId: row.id,
        assigneeId: actors[assignee],
        state,
        priority,
        dueDate,
        labels: labelIds(ids, detail?.labels),
        ...(detail?.summary ? { summary: detail.summary } : {}),
        ...(detail?.description ? { description: detail.description } : {}),
      });
      ids.set(ref, task.id);
    }
  }
  await api('POST', `/orgs/${orgId}/tasks/${idOf(ids, 'release-notes')}/dependencies`, {
    blockingTaskId: idOf(ids, 'csv-export'),
  });
}

/** Add one task's icon, subtasks, and comments. */
async function furnishTask(
  { api, orgId, teamId, actors, ids }: Seeding,
  projectId: string,
  [ref, , , , , dueDate]: TaskSeed,
): Promise<void> {
  const detail = TASK_DETAILS[ref];
  if (!detail) return;
  const taskId = idOf(ids, ref);
  if (detail.glyph) await setGlyph(api, orgId, 'task', taskId, detail.glyph);
  // A parent completes when all its subtasks do, so a subtask created already done would close
  // the parent and the next open one would reopen it to Backlog. Every subtask opens first, and
  // only then do the finished ones move on, the way the work happened.
  const subtasks = detail.subtasks ?? [];
  for (const [subRef, title, assignee] of subtasks) {
    const subtask = await api<{ id: string }>('POST', `/orgs/${orgId}/tasks`, {
      title,
      teamId,
      projectId,
      parentTaskId: taskId,
      assigneeId: actors[assignee],
      state: 'todo',
      priority: 'medium',
      dueDate,
    });
    ids.set(subRef, subtask.id);
  }
  for (const [subRef, , , state] of subtasks) {
    if (state === 'todo') continue;
    await api('PATCH', `/orgs/${orgId}/tasks/${idOf(ids, subRef)}`, { state });
  }
  for (const body of detail.comments ?? []) {
    await api('POST', `/orgs/${orgId}/comments`, { subjectType: 'task', subjectId: taskId, body });
  }
}

/**
 * Give every project its icon, color, milestones, and comment, and every task its icon, subtasks,
 * and comments.
 */
async function furnishWork(seeding: Seeding): Promise<void> {
  const { api, orgId, ids } = seeding;
  log('adding milestones, icons, subtasks, and comments');
  for (const project of [...PLAN_PROJECTS, ...OTHER_PROJECTS]) {
    const projectId = idOf(ids, project.ref);
    await setGlyph(api, orgId, 'project', projectId, project.glyph);
    for (const [name, targetDate] of project.milestones) {
      await api('POST', `/orgs/${orgId}/projects/${projectId}/milestones`, { name, targetDate });
    }
    for (const task of project.tasks) await furnishTask(seeding, projectId, task);
    const body = PROJECT_COMMENTS[project.ref];
    if (body) {
      await api('POST', `/orgs/${orgId}/comments`, {
        subjectType: 'project',
        subjectId: projectId,
        body,
      });
    }
  }
}

/** Save and accept Jordan's plan for the capture day, as the day planner would. */
async function planJordansDay({ api, orgId, ids }: Seeding): Promise<void> {
  log(`planning ${ACCOUNT_NAME}'s day for ${HUB_DATE}`);
  const day = await api<{ revision: number }>('GET', `/daily-plan/day/${HUB_DATE}`);
  const draft = {
    date: HUB_DATE,
    finishAt: localInstant(DAY_FINISH),
    mainTaskId: idOf(ids, 'csv-review'),
    tasks: DAY_BLOCKS.map(([ref, start, end], sort) => ({
      taskId: idOf(ids, ref),
      organizationId: orgId,
      plannedMinutes: minutesBetween(start, end),
      sort,
      selectionSource: 'explicit',
      durationSource: 'edited',
      durationResolved: true,
    })),
    sessions: DAY_BLOCKS.map(([ref, start, end], index) => ({
      id: `block-${String(index + 1)}`,
      startsAt: localInstant(start),
      endsAt: localInstant(end),
      allocations: [{ taskId: idOf(ids, ref), plannedMinutes: minutesBetween(start, end) }],
      pinned: true,
      placementSource: 'manual',
    })),
    settings: { startAt: localInstant(DAY_START), bufferPercent: 15 },
  };
  const saved = await api<{ revision: number }>('PUT', `/daily-plan/day/${HUB_DATE}/draft`, {
    draft,
    resumeStep: 'review_plan',
    expectedRevision: day.revision,
  });
  await api('POST', `/daily-plan/day/${HUB_DATE}/confirm`, { expectedRevision: saved.revision });
}

/**
 * Stage Athena part way through the work Jordan handed it from the CSV export brief.
 *
 * @remarks
 * Locally Athena runs against a scripted model inside the request that starts it, so no public
 * route leaves a session running. The local-only demo route opens the session through the same
 * dispatcher the companion uses, links it to the task, and writes the request and Athena's notes
 * at the demo times given here.
 */
async function stageAthenaWork(demoApi: Api, { orgId, ids }: Seeding): Promise<string> {
  log('staging Athena on the CSV export');
  const staged = await demoApi<{ sessionId: string }>('POST', `/orgs/${orgId}/athena-work`, {
    taskId: idOf(ids, ATHENA_WORK.task),
    prompt: ATHENA_WORK.prompt,
    startedAt: localInstant(ATHENA_WORK.startedAt),
    steps: ATHENA_WORK.steps.map(([at, text]) => ({ at: localInstant(at), text })),
  });
  return staged.sessionId;
}

/** Shape one request's input for the tool it calls: a Docket change names its workspace and task. */
function requestInput(
  request: Extract<AthenaRequest, { kind: 'approval' }>,
  orgId: string,
  taskId: string,
): Readonly<Record<string, unknown>> {
  if (request.tool !== 'update') return request.input;
  return { orgId, entity: 'task', scope: { ids: [taskId] }, set: request.input };
}

/** Leave Athena waiting on Jordan for each request, so Needs you has something to decide. */
async function stageAthenaRequests(demoApi: Api, { orgId, ids }: Seeding): Promise<void> {
  log('staging what Athena waits on Jordan for');
  for (const request of ATHENA_REQUESTS) {
    const { task, prompt, startedAt, at, ...waitingOn } = request;
    const taskId = idOf(ids, task);
    await demoApi('POST', `/orgs/${orgId}/athena-work`, {
      taskId,
      prompt,
      startedAt: localInstant(startedAt),
      steps: [],
      waitingOn: {
        ...waitingOn,
        at: localInstant(at),
        ...(request.kind === 'approval' ? { input: requestInput(request, orgId, taskId) } : {}),
      },
    });
  }
}

/**
 * Move every stamp the seed made onto the weeks before the capture day, so creation dates and the
 * activity feed agree with the demo clock. Runs last, once every record exists.
 */
async function backdateHistory(demoApi: Api, orgId: string): Promise<void> {
  log('moving the seeded history onto the weeks before the capture day');
  const moved = await demoApi<{ tables: Record<string, number>; skipped: Record<string, string> }>(
    'POST',
    `/orgs/${orgId}/backdate`,
    { startAt: HISTORY_START, endAt: localInstant(HISTORY_END) },
  );
  const rows = Object.values(moved.tables).reduce((sum, count) => sum + count, 0);
  log(`moved ${String(rows)} rows across ${String(Object.keys(moved.tables).length)} tables`);
}

/** Where the workspace is created, and as whom. */
export interface NorthlineAccount {
  /** The dev stack's web origin, which must be local. */
  readonly webOrigin: string;
  /** The dev stack's API origin, which must be local. */
  readonly apiOrigin: string;
  /** The signed-in browser's cookies, as one `cookie` header. */
  readonly cookie: string;
}

/**
 * Create the Northline workspace in an account that does not have one yet.
 *
 * @param account - The signed-in account and the local stack it belongs to.
 * @returns the ids captures and flows open screens with.
 * @throws When either origin is not local, or the account already has a Northline workspace.
 */
export async function seedNorthline({ webOrigin, apiOrigin, cookie }: NorthlineAccount) {
  assertLocalAuditOrigins({ apiOrigin, webOrigin });
  const seeding = await createWorkspace(apiClient(apiOrigin, webOrigin, cookie), apiOrigin);
  await addLabelsAndPrograms(seeding);
  const planId = await buildOutcomePlan(seeding);
  await addOtherWork(seeding);
  await furnishWork(seeding);
  await planJordansDay(seeding);
  const demoApi = apiClient(apiOrigin, webOrigin, cookie, '/internal/demo');
  const athenaSessionId = await stageAthenaWork(demoApi, seeding);
  await stageAthenaRequests(demoApi, seeding);
  await backdateHistory(demoApi, seeding.orgId);

  const { ids } = seeding;
  const projects = [...PLAN_PROJECTS, ...OTHER_PROJECTS];
  return {
    orgId: seeding.orgId,
    teamId: seeding.teamId,
    planId,
    initiativeId: idOf(ids, 'outcome'),
    programId: idOf(ids, 'program:monetization'),
    actorId: seeding.actors.sam,
    taskId: idOf(ids, 'csv-export'),
    openTaskId: idOf(ids, 'announcement'),
    athenaSessionId,
    taskIds: Object.fromEntries(
      projects.flatMap(({ tasks }) => tasks.map(([ref]) => [ref, idOf(ids, ref)])),
    ),
    projectIds: Object.fromEntries(projects.map(({ ref }) => [ref, idOf(ids, ref)])),
    hubDate: HUB_DATE,
  };
}

/** The ids of the records {@link seedNorthline} created. */
export type NorthlineIds = Awaited<ReturnType<typeof seedNorthline>>;
