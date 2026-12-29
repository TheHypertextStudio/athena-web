import type * as DbModule from '@docket/db';

import { one, seedUserWithHub } from '../../support/routes-harness';
import { seedSlackTask, type SeededSlackWorkspace } from './app-home-fixtures';

export async function seedAthenaSession(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  status: 'running' | 'awaiting_approval',
): Promise<string> {
  const taskId = await seedSlackTask(db, schema, ws, `Athena ${status}`);
  const row = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: ws.ownerUserId,
        contextOrganizationId: ws.orgId,
        taskId,
        kind: 'chat',
        trigger: 'delegation',
        status,
        currentStep: 'Working',
      })
      .returning({ id: schema.agentSession.id }),
  );
  return row.id;
}

export async function seedRegisteredSession(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  status: 'running' | 'awaiting_approval',
): Promise<{ readonly sessionId: string }> {
  const agentActor = one(
    await db
      .insert(schema.actor)
      .values({ organizationId: ws.orgId, kind: 'agent', displayName: `Bot-${status}` })
      .returning({ id: schema.actor.id }),
  );
  const agentRow = one(
    await db
      .insert(schema.agent)
      .values({ organizationId: ws.orgId, actorId: agentActor.id })
      .returning({ id: schema.agent.id }),
  );
  const row = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'registered_agent',
        organizationId: ws.orgId,
        agentId: agentRow.id,
        initiatorId: ws.ownerActorId,
        trigger: 'delegation',
        status,
      })
      .returning({ id: schema.agentSession.id }),
  );
  return { sessionId: row.id };
}

export async function seedAthenaProposal(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  proposalGroupId: string,
): Promise<{ readonly sessionId: string; readonly proposalGroupId: string }> {
  const sessionId = await seedAthenaSession(db, schema, ws, 'awaiting_approval');
  await db.insert(schema.sessionActivity).values({
    sessionId,
    organizationId: null,
    type: 'action',
    approvalStatus: 'proposed',
    proposalGroupId,
    body: {
      text: 'Do safe thing',
      action: {
        kind: 'update_task',
        summary: 'Update task',
        toolCall: {
          connection: 'docket',
          tool: 'update_task',
          toolUseId: `tu-${proposalGroupId}`,
          input: {},
        },
      },
    },
  });
  return { sessionId, proposalGroupId };
}

export async function seedRegisteredProposal(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  proposalGroupId: string,
): Promise<{ readonly sessionId: string; readonly proposalGroupId: string }> {
  const { sessionId } = await seedRegisteredSession(db, schema, ws, 'awaiting_approval');
  await db.insert(schema.sessionActivity).values({
    sessionId,
    organizationId: ws.orgId,
    type: 'action',
    approvalStatus: 'proposed',
    proposalGroupId,
    body: {
      text: 'Proposed registered action',
      action: {
        kind: 'update_task',
        summary: 'Update task',
        toolCall: {
          connection: 'docket',
          tool: 'update_task',
          toolUseId: `tu-${proposalGroupId}`,
          input: {},
        },
      },
    },
  });
  return { sessionId, proposalGroupId };
}

export async function seedViewerMember(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  suffix: string,
): Promise<{ readonly userId: string; readonly slackUserId: string }> {
  const userId = await seedUserWithHub(db, schema, `Viewer-${suffix}`);
  const viewerRole = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: ws.orgId,
        key: `viewer_${suffix}`,
        name: 'Viewer',
        capabilities: ['view'],
        baseCapability: 'view',
      })
      .returning({ id: schema.role.id }),
  );
  await db.insert(schema.actor).values({
    organizationId: ws.orgId,
    kind: 'human',
    userId,
    roleId: viewerRole.id,
    displayName: `Viewer ${suffix}`,
    status: 'active',
  });
  const slackUserId = `U-VIEW-${suffix}`;
  await db.insert(schema.account).values({
    accountId: slackUserId,
    providerId: 'slack',
    userId,
    accessToken: 'sealed-viewer-token',
    scope: 'users.profile:write',
  });
  return { userId, slackUserId };
}

export async function seedElicitation(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  now: Date,
  spec: Record<string, unknown>,
): Promise<string> {
  const taskId = await seedSlackTask(db, schema, ws, `Q-${Math.random().toString(36).slice(2, 6)}`);
  const sessionId = await seedAthenaSession(db, schema, ws, 'running');
  const activity = one(
    await db
      .insert(schema.sessionActivity)
      .values({
        sessionId,
        organizationId: null,
        type: 'elicitation',
        body: { text: 'Answer me' },
      })
      .returning({ id: schema.sessionActivity.id }),
  );
  const el = one(
    await db
      .insert(schema.agentElicitation)
      .values({
        sessionId,
        activityId: activity.id,
        organizationId: ws.orgId,
        taskId,
        askedUserId: ws.ownerUserId,
        question: 'Answer me',
        actionSummary: 'Provide input',
        spec: spec as typeof schema.agentElicitation.$inferInsert.spec,
        status: 'pending',
        timeSensitive: false,
        expiresAt: new Date(now.getTime() + 60 * 60_000),
      })
      .returning({ id: schema.agentElicitation.id }),
  );
  return el.id;
}
