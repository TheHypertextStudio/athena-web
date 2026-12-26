import { describe, expect, it } from 'vitest';

import { type TaskViewRow, WorkViewQueryResponse } from '@docket/work/work-view-contract';

import { appWithActor, fakeSession, seedBaseOrg } from '../support/routes-harness';
import { taskRequest } from '../work-views/request-fixtures';
import { JSON_HEADERS, schema, workViews } from './work-views-harness';

function requireRow<T>(row: T | undefined, label: string): T {
  if (!row) throw new Error(`${label} insert failed`);
  return row;
}

async function seedFixture() {
  const { orgId, teamId, statusId } = await seedBaseOrg(schema.db, schema);
  const agentActor = requireRow(
    (
      await schema.db
        .insert(schema.actor)
        .values({ organizationId: orgId, kind: 'agent', displayName: 'Runner', status: 'active' })
        .returning({ id: schema.actor.id })
    )[0],
    'agent actor',
  );
  const agentRow = requireRow(
    (
      await schema.db
        .insert(schema.agent)
        .values({ organizationId: orgId, actorId: agentActor.id })
        .returning({ id: schema.agent.id })
    )[0],
    'agent',
  );
  const users = await schema.db
    .insert(schema.user)
    .values([
      { name: 'Owner', email: `wv-owner-${Math.random().toString(36).slice(2)}@e.com` },
      { name: 'Other', email: `wv-other-${Math.random().toString(36).slice(2)}@e.com` },
    ])
    .returning({ id: schema.user.id });
  const ownerUser = requireRow(users[0], 'owner user');
  const otherUser = requireRow(users[1], 'other user');
  const ownerActor = requireRow(
    (
      await schema.db
        .insert(schema.actor)
        .values({
          organizationId: orgId,
          kind: 'human',
          displayName: 'Owner',
          userId: ownerUser.id,
          status: 'active',
        })
        .returning({ id: schema.actor.id })
    )[0],
    'owner actor',
  );
  const tasks = await schema.db
    .insert(schema.task)
    .values(
      ['Priority task', 'Terminal task', 'Private Athena task'].map((title) => ({
        organizationId: orgId,
        teamId,
        title,
        state: 'todo' as const,
        statusId: statusId('task', 'todo'),
        visibility: 'public' as const,
      })),
    )
    .returning({ id: schema.task.id });
  return {
    orgId,
    agentId: agentRow.id,
    ownerUserId: ownerUser.id,
    otherUserId: otherUser.id,
    ownerActorId: ownerActor.id,
    priorityTaskId: requireRow(tasks[0], 'priority task').id,
    terminalTaskId: requireRow(tasks[1], 'terminal task').id,
    privateTaskId: requireRow(tasks[2], 'private task').id,
  };
}

async function queryTasksById(
  app: ReturnType<typeof appWithActor>,
): Promise<Map<string, TaskViewRow>> {
  const response = await app.request('/query', {
    method: 'POST',
    headers: JSON_HEADERS,
    body: JSON.stringify(taskRequest()),
  });
  expect(response.status).toBe(200);
  const parsed = WorkViewQueryResponse.parse(await response.json());
  if (parsed.target !== 'task') throw new Error('expected task target');
  return new Map(parsed.rows.map((row) => [row.id, row]));
}

describe('work-view task liveSession projection', () => {
  it('picks the highest-priority visible session, hides terminal states, and isolates private Athena sessions', async () => {
    const f = await seedFixture();
    const sessions = await schema.db
      .insert(schema.agentSession)
      .values([
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.priorityTaskId,
          trigger: 'assignment',
          status: 'awaiting_approval',
        },
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.priorityTaskId,
          trigger: 'assignment',
          status: 'running',
        },
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.priorityTaskId,
          trigger: 'assignment',
          status: 'awaiting_input',
        },
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.priorityTaskId,
          trigger: 'assignment',
          status: 'pending',
        },
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.priorityTaskId,
          trigger: 'assignment',
          status: 'failed',
        },
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.terminalTaskId,
          trigger: 'assignment',
          status: 'completed',
        },
        {
          executorKind: 'registered_agent',
          organizationId: f.orgId,
          agentId: f.agentId,
          taskId: f.terminalTaskId,
          trigger: 'assignment',
          status: 'canceled',
        },
        {
          executorKind: 'athena',
          ownerUserId: f.otherUserId,
          contextOrganizationId: f.orgId,
          taskId: f.privateTaskId,
          trigger: 'assignment',
          status: 'running',
        },
      ])
      .returning({ id: schema.agentSession.id });
    const approvalSession = requireRow(sessions[0], 'approval session');

    const app = appWithActor(
      workViews,
      f.orgId,
      ['view'],
      f.ownerActorId,
      fakeSession(f.ownerUserId),
    );
    const first = await queryTasksById(app);
    expect(first.get(f.priorityTaskId)?.liveSession).toEqual({
      id: approvalSession.id,
      status: 'awaiting_approval',
    });
    expect(first.get(f.terminalTaskId)?.liveSession).toBeNull();
    expect(first.get(f.privateTaskId)?.liveSession).toBeNull();

    const ownSession = requireRow(
      (
        await schema.db
          .insert(schema.agentSession)
          .values({
            executorKind: 'athena',
            ownerUserId: f.ownerUserId,
            contextOrganizationId: f.orgId,
            taskId: f.privateTaskId,
            trigger: 'assignment',
            status: 'awaiting_input',
          })
          .returning({ id: schema.agentSession.id })
      )[0],
      'own session',
    );
    const second = await queryTasksById(app);
    expect(second.get(f.privateTaskId)?.liveSession).toEqual({
      id: ownSession.id,
      status: 'awaiting_input',
    });
  });
});
