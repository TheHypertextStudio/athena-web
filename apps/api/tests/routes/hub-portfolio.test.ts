import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { assertDefined } from '@docket/test-utils';

import type hubRouter from '../../src/routes/hub';
import { appWithSession, fakeSession, getDb, seedBaseOrg } from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hub!: typeof hubRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
});

async function seedMember(): Promise<{
  userId: string;
  org: Awaited<ReturnType<typeof seedBaseOrg>>;
}> {
  const [user] = await db
    .insert(schema.user)
    .values({ name: 'Ada', email: `portfolio-${Math.random().toString(36).slice(2)}@e.com` })
    .returning({ id: schema.user.id });
  const userId = assertDefined(user).id;
  await db.insert(schema.hub).values({ userId });
  const org = await seedBaseOrg(db, schema);
  await db.insert(schema.actor).values({
    organizationId: org.orgId,
    kind: 'human',
    displayName: 'Ada',
    userId,
    status: 'active',
  });
  return { userId, org };
}

describe('hub /portfolio enriched metrics', () => {
  it('returns active initiatives, task progress, live agent/approval counts, and program activeTaskCount', async () => {
    const { userId, org } = await seedMember();
    const [agentActor] = await db
      .insert(schema.actor)
      .values({ organizationId: org.orgId, kind: 'agent', displayName: 'Helper', status: 'active' })
      .returning({ id: schema.actor.id });
    const [agentRow] = await db
      .insert(schema.agent)
      .values({ organizationId: org.orgId, actorId: assertDefined(agentActor).id })
      .returning({ id: schema.agent.id });

    const [activeInit] = await db
      .insert(schema.initiative)
      .values({
        organizationId: org.orgId,
        name: 'Active Init',
        status: 'active',
        statusId: org.statusId('initiative', 'active'),
        createdBy: org.humanActorId,
      })
      .returning({ id: schema.initiative.id });
    await db.insert(schema.initiative).values({
      organizationId: org.orgId,
      name: 'Proposed Init',
      status: 'proposed',
      statusId: org.statusId('initiative', 'proposed'),
      createdBy: org.humanActorId,
    });
    const [prog] = await db
      .insert(schema.program)
      .values({
        organizationId: org.orgId,
        name: 'Direct Ops',
        status: 'active',
        statusId: org.statusId('program', 'active'),
        createdBy: org.humanActorId,
      })
      .returning({ id: schema.program.id });
    const [proj] = await db
      .insert(schema.project)
      .values({
        organizationId: org.orgId,
        name: 'Tracked Build',
        teamId: org.teamId,
        status: 'active',
        statusId: org.statusId('project', 'active'),
        createdBy: org.humanActorId,
      })
      .returning({ id: schema.project.id });

    await db.insert(schema.initiativeProject).values({
      initiativeId: assertDefined(activeInit).id,
      projectId: assertDefined(proj).id,
      organizationId: org.orgId,
    });
    await db.insert(schema.initiativeProgram).values({
      initiativeId: assertDefined(activeInit).id,
      programId: assertDefined(prog).id,
      organizationId: org.orgId,
    });

    const [doneTask] = await db
      .insert(schema.task)
      .values({
        organizationId: org.orgId,
        title: 'Done task',
        teamId: org.teamId,
        projectId: assertDefined(proj).id,
        state: 'done',
        statusId: org.statusId('task', 'done'),
        completedAt: new Date(),
        createdBy: org.humanActorId,
      })
      .returning({ id: schema.task.id });
    const [runningTask] = await db
      .insert(schema.task)
      .values({
        organizationId: org.orgId,
        title: 'Running task',
        teamId: org.teamId,
        projectId: assertDefined(proj).id,
        state: 'todo',
        statusId: org.statusId('task', 'todo'),
        createdBy: org.humanActorId,
      })
      .returning({ id: schema.task.id });
    await db.insert(schema.task).values({
      organizationId: org.orgId,
      title: 'Program task',
      teamId: org.teamId,
      programId: assertDefined(prog).id,
      state: 'todo',
      statusId: org.statusId('task', 'todo'),
      createdBy: org.humanActorId,
    });
    await db.insert(schema.agentSession).values([
      {
        executorKind: 'registered_agent',
        organizationId: org.orgId,
        agentId: assertDefined(agentRow).id,
        taskId: assertDefined(runningTask).id,
        trigger: 'assignment',
        status: 'running',
      },
      {
        executorKind: 'registered_agent',
        organizationId: org.orgId,
        agentId: assertDefined(agentRow).id,
        taskId: assertDefined(doneTask).id,
        trigger: 'assignment',
        status: 'awaiting_approval',
      },
    ]);

    const app = appWithSession(hub, fakeSession(userId));
    const portfolio = (await (await app.request('/portfolio')).json()) as {
      initiatives: { id: string; name: string; projectIds: string[]; programIds: string[] }[];
      swimlanes: {
        organization: { id: string };
        programs: { program: { id: string }; projects: unknown[]; activeTaskCount: number }[];
        unassigned: {
          id: string;
          completedTaskCount: number;
          totalTaskCount: number;
          activeAgentCount: number;
          pendingApprovalCount: number;
        }[];
      }[];
    };

    const matchedInit = assertDefined(
      portfolio.initiatives.find((item) => item.id === assertDefined(activeInit).id),
    );
    expect(portfolio.initiatives.some((item) => item.name === 'Proposed Init')).toBe(false);
    expect(matchedInit.projectIds).toEqual([assertDefined(proj).id]);
    expect(matchedInit.programIds).toEqual([assertDefined(prog).id]);

    const lane = assertDefined(portfolio.swimlanes.find((s) => s.organization.id === org.orgId));
    expect(lane.unassigned.find((p) => p.id === assertDefined(proj).id)).toMatchObject({
      completedTaskCount: 1,
      totalTaskCount: 2,
      activeAgentCount: 1,
      pendingApprovalCount: 1,
    });
    const programLane = assertDefined(
      lane.programs.find((p) => p.program.id === assertDefined(prog).id),
    );
    expect(programLane.projects).toHaveLength(0);
    expect(programLane.activeTaskCount).toBe(1);
  });
});
