/** Wave 2 backend wiring tests: time-submissions mount, subagent execution ledger, and cancel cleanup. */
import { OrganizationId } from '@docket/identity-access/ids';
import { TimeRecordId } from '@docket/planning/ids';
import { eq } from 'drizzle-orm';
import { describe, expect, it } from 'vitest';

import meAthena from '../../src/routes/me-athena';
import orgs from '../../src/routes/orgs';
import agentSessions from '../../src/routes/agent-sessions';
import { ensureDefaultAgent } from '../../src/lib/default-agent';
import { createTimeRecord, replaceTimeAllocations } from '../../src/time/service';
import { createTimeSubmission } from '../../src/time/reporting';
import { finishOpenSessionExecutions, startSessionExecution } from '../../src/time/agent-execution';
import {
  addMember,
  appWithActor,
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedOrg,
  seedStatuses,
  seedUserWithHub,
} from '../support/routes-harness';
import { assertDefined } from '@docket/test-utils';

describe('Wave 2 backend wiring', () => {
  it('mounts GET /v1/orgs/:orgId/time-submissions inside orgs router', async () => {
    const schema = await getDb();
    const { db } = schema;
    const userId = await seedUserWithHub(db, schema, 'Wave2Time');
    const orgId = await seedOrg(db, schema);
    const statusId = await seedStatuses(db, schema, orgId);
    const actorId = await addMember(db, schema, orgId, userId, 'owner');
    const roleRow = one(
      await db
        .select({ id: schema.role.id })
        .from(schema.role)
        .where(eq(schema.role.organizationId, orgId)),
    );
    await db
      .update(schema.role)
      .set({ capabilities: ['view', 'contribute'] })
      .where(eq(schema.role.id, roleRow.id));
    await db.insert(schema.grant).values({
      organizationId: orgId,
      subjectKind: 'actor',
      subjectId: actorId,
      resourceKind: 'organization',
      resourceId: orgId,
      capabilities: ['contribute'],
      effect: 'allow',
      cascades: true,
    });
    const teamRow = one(
      await db
        .insert(schema.team)
        .values({
          organizationId: orgId,
          name: 'Core',
          key: `T${Math.random().toString(36).slice(2, 5)}`,
        })
        .returning({ id: schema.team.id }),
    );
    const taskRow = one(
      await db
        .insert(schema.task)
        .values({
          organizationId: orgId,
          teamId: teamRow.id,
          title: 'Time route task',
          state: 'todo',
          statusId: statusId('task', 'todo'),
          createdBy: actorId,
        })
        .returning({ id: schema.task.id }),
    );

    const record = await createTimeRecord(userId, {
      startNow: false,
      startsAt: '2026-07-01T09:00:00.000Z',
      endsAt: '2026-07-01T10:00:00.000Z',
      context: { label: 'Mounted route check', taskId: taskRow.id },
    });
    await replaceTimeAllocations(userId, record.id, {
      allocations: [{ targetKind: 'workspace', targetId: orgId, basisPoints: 10_000 }],
    });
    await createTimeSubmission(userId, {
      organizationId: OrganizationId.parse(orgId),
      periodStartsAt: '2026-07-01T00:00:00.000Z',
      periodEndsAt: '2026-07-20T00:00:00.000Z',
      timezone: 'America/Los_Angeles',
      measure: 'human_effort',
      roundingPolicy: 'none',
      timeRecordIds: [TimeRecordId.parse(record.id)],
    });

    const res = await appWithSession(orgs, fakeSession(userId)).request(
      `/${orgId}/time-submissions`,
    );
    expect(res.status).toBe(200);
    const body = (await res.json()) as { items: { organizationId: string }[] };
    expect(body.items).toEqual([expect.objectContaining({ organizationId: orgId })]);
  });

  it('links child sessions to active parent agentExecution and closes open executions', async () => {
    const schema = await getDb();
    const { db } = schema;
    const userId = await seedUserWithHub(db, schema, 'Wave2Exec');
    const orgId = await seedOrg(db, schema);
    const humanActorId = await addMember(db, schema, orgId, userId);

    const parent = one(
      await db
        .insert(schema.agentSession)
        .values({
          executorKind: 'athena',
          ownerUserId: userId,
          contextOrganizationId: orgId,
          initiatorId: humanActorId,
          trigger: 'delegation',
          status: 'running',
        })
        .returning({ id: schema.agentSession.id }),
    );
    const child = one(
      await db
        .insert(schema.agentSession)
        .values({
          executorKind: 'athena',
          ownerUserId: userId,
          contextOrganizationId: orgId,
          parentSessionId: parent.id,
          initiatorId: humanActorId,
          trigger: 'delegation',
          status: 'running',
        })
        .returning({ id: schema.agentSession.id }),
    );

    const parentExecId = await startSessionExecution(parent.id);
    const childExecId = await startSessionExecution(child.id);
    const childExec = one(
      await db
        .select()
        .from(schema.agentExecution)
        .where(eq(schema.agentExecution.id, childExecId)),
    );
    expect(childExec.parentExecutionId).toBe(parentExecId);

    await db
      .update(schema.agentSession)
      .set({ status: 'completed', endedAt: new Date() })
      .where(eq(schema.agentSession.id, child.id));
    await finishOpenSessionExecutions([parent.id, child.id]);
    const settledChild = one(
      await db
        .select()
        .from(schema.agentExecution)
        .where(eq(schema.agentExecution.id, childExecId)),
    );
    expect(settledChild.status).toBe('completed');
    expect(settledChild.endedAt).not.toBeNull();
  });

  it('cancels pending elicitations, spawned children, and open executions on org and personal cancel', async () => {
    const schema = await getDb();
    const { db } = schema;
    const userId = await seedUserWithHub(db, schema, 'Wave2Cancel');
    const orgId = await seedOrg(db, schema);
    const statusId = await seedStatuses(db, schema, orgId);
    const actorId = await addMember(db, schema, orgId, userId);
    const agent = await ensureDefaultAgent(orgId, actorId);
    const [team] = await db
      .insert(schema.team)
      .values({
        organizationId: orgId,
        name: 'Ops',
        key: `W2${Math.random().toString(36).slice(2, 5)}`,
      })
      .returning({ id: schema.team.id });
    const [elicitTask] = await db
      .insert(schema.task)
      .values({
        organizationId: orgId,
        teamId: assertDefined(team).id,
        title: 'Clarify rollout',
        state: 'todo',
        statusId: statusId('task', 'todo'),
        createdBy: actorId,
      })
      .returning({ id: schema.task.id });

    const [orgParent] = await db
      .insert(schema.agentSession)
      .values({
        organizationId: orgId,
        agentId: agent.id,
        initiatorId: actorId,
        trigger: 'delegation',
        status: 'awaiting_input',
      })
      .returning({ id: schema.agentSession.id });
    const [orgChild] = await db
      .insert(schema.agentSession)
      .values({
        organizationId: orgId,
        agentId: agent.id,
        parentSessionId: assertDefined(orgParent).id,
        initiatorId: actorId,
        trigger: 'delegation',
        status: 'running',
      })
      .returning({ id: schema.agentSession.id });
    const [orgAct] = await db
      .insert(schema.sessionActivity)
      .values({
        sessionId: assertDefined(orgParent).id,
        organizationId: orgId,
        type: 'elicitation',
        body: { text: 'Proceed?', toolUseId: 'toolu_org' },
      })
      .returning({ id: schema.sessionActivity.id });
    const [orgElicit] = await db
      .insert(schema.agentElicitation)
      .values({
        sessionId: assertDefined(orgParent).id,
        activityId: assertDefined(orgAct).id,
        organizationId: orgId,
        askedUserId: userId,
        taskId: assertDefined(elicitTask).id,
        toolUseId: 'toolu_org',
        question: 'Proceed?',
        actionSummary: 'Proceed with rollout',
        spec: { kind: 'confirm', confirmLabel: 'Yes', declineLabel: 'No' },
        timeoutPolicy: 'ambiguous',
        expiresAt: new Date(Date.now() + 60_000),
      })
      .returning({ id: schema.agentElicitation.id });
    const [openExec] = await db
      .insert(schema.agentExecution)
      .values({ sessionId: assertDefined(orgChild).id, status: 'running', startedAt: new Date() })
      .returning({ id: schema.agentExecution.id });

    const orgRes = await appWithActor(
      agentSessions,
      orgId,
      ['contribute'],
      actorId,
      fakeSession(userId),
    ).request(`/${assertDefined(orgParent).id}/cancel`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    expect(orgRes.status).toBe(200);
    expect(
      one(
        await db
          .select({ status: schema.agentElicitation.status })
          .from(schema.agentElicitation)
          .where(eq(schema.agentElicitation.id, assertDefined(orgElicit).id)),
      ).status,
    ).toBe('canceled');
    expect(
      one(
        await db
          .select({ status: schema.agentSession.status })
          .from(schema.agentSession)
          .where(eq(schema.agentSession.id, assertDefined(orgChild).id)),
      ).status,
    ).toBe('canceled');
    expect(
      one(
        await db
          .select()
          .from(schema.agentExecution)
          .where(eq(schema.agentExecution.id, assertDefined(openExec).id)),
      ),
    ).toMatchObject({ status: 'canceled' });

    const [meParent] = await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: userId,
        contextOrganizationId: orgId,
        trigger: 'delegation',
        status: 'awaiting_input',
      })
      .returning({ id: schema.agentSession.id });
    const [meChild] = await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: userId,
        contextOrganizationId: orgId,
        parentSessionId: assertDefined(meParent).id,
        trigger: 'delegation',
        status: 'awaiting_input',
      })
      .returning({ id: schema.agentSession.id });
    const [meAct] = await db
      .insert(schema.sessionActivity)
      .values({
        sessionId: assertDefined(meChild).id,
        organizationId: orgId,
        type: 'elicitation',
        body: { text: 'Confirm child?', toolUseId: 'toolu_child' },
      })
      .returning({ id: schema.sessionActivity.id });
    await db.insert(schema.agentElicitation).values({
      sessionId: assertDefined(meChild).id,
      activityId: assertDefined(meAct).id,
      organizationId: orgId,
      askedUserId: userId,
      taskId: assertDefined(elicitTask).id,
      toolUseId: 'toolu_child',
      question: 'Confirm child?',
      actionSummary: 'Confirm spawned agent question',
      spec: { kind: 'confirm', confirmLabel: 'Yes', declineLabel: 'No' },
      timeoutPolicy: 'ambiguous',
      expiresAt: new Date(Date.now() + 60_000),
    });

    const meRes = await appWithSession(meAthena, fakeSession(userId)).request(
      `/sessions/${assertDefined(meParent).id}/cancel`,
      { method: 'POST' },
    );
    expect(meRes.status).toBe(200);
    expect(
      one(
        await db
          .select({ status: schema.agentElicitation.status })
          .from(schema.agentElicitation)
          .where(eq(schema.agentElicitation.sessionId, assertDefined(meChild).id)),
      ).status,
    ).toBe('canceled');
  });
});
