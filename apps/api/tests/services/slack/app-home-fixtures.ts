import { eq } from 'drizzle-orm';

import type * as DbModule from '@docket/db';

import { one, seedBaseOrg, seedUserWithHub } from '../../support/routes-harness';

export interface SeededSlackWorkspace {
  readonly orgId: string;
  readonly teamId: string;
  readonly teamDbId: string;
  readonly statusId: string;
  readonly integrationId: string;
  readonly ownerUserId: string;
  readonly ownerActorId: string;
  readonly ownerSlackId: string;
  readonly teammateUserId: string;
  readonly teammateActorId: string;
  readonly teammateSlackId: string;
}

export interface SeededNeedsYouItems {
  readonly decisionSessionId: string;
  readonly proposalGroupId: string;
  readonly elicitationId: string;
  readonly reviewClaimId: string;
  readonly blockedClaimId: string;
  readonly blockedTaskId: string;
  readonly contextRequestId: string;
}

async function grantOrgManage(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  orgId: string,
  actorIds: readonly string[],
): Promise<void> {
  await db.insert(schema.grant).values(
    actorIds.map((subjectId) => ({
      organizationId: orgId,
      subjectKind: 'actor' as const,
      subjectId,
      resourceKind: 'organization' as const,
      resourceId: orgId,
      capabilities: ['manage', 'assign', 'contribute', 'view'] satisfies (
        'manage' | 'assign' | 'contribute' | 'view'
      )[],
      effect: 'allow' as const,
      cascades: true,
    })),
  );
}

interface LinkSlackAccountsInput {
  readonly orgId: string;
  readonly teamId: string;
  readonly ownerActorId: string;
  readonly ownerUserId: string;
  readonly teammateUserId: string;
  readonly ownerSlackId: string;
  readonly teammateSlackId: string;
  readonly suffix: string;
}

async function linkSlackAccounts(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: LinkSlackAccountsInput,
): Promise<string> {
  const intg = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: ws.orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        createdBy: ws.ownerActorId,
        connection: {
          externalWorkspaceId: ws.teamId,
          account: `Workspace ${ws.suffix}`,
          credentialsRef: `account:slack:bot:${ws.teamId}`,
          appActorId: `B-${ws.suffix}`,
        },
      })
      .returning({ id: schema.integration.id }),
  );
  await db.insert(schema.account).values([
    {
      accountId: ws.ownerSlackId,
      providerId: 'slack',
      userId: ws.ownerUserId,
      accessToken: 'sealed-owner-token',
      scope: 'users.profile:write',
    },
    {
      accountId: ws.teammateSlackId,
      providerId: 'slack',
      userId: ws.teammateUserId,
      accessToken: 'sealed-teammate-token',
      scope: 'users.profile:write',
    },
  ]);
  return intg.id;
}

export async function seedSlackWorkspace(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  suffix: string,
): Promise<SeededSlackWorkspace> {
  const base = await seedBaseOrg(db, schema);
  const ownerUserId = await seedUserWithHub(db, schema, `Owner-${suffix}`);
  const teammateUserId = await seedUserWithHub(db, schema, `Teammate-${suffix}`);
  const ownerRole = one(
    await db
      .insert(schema.role)
      .values({
        organizationId: base.orgId,
        key: `owner_${suffix}`,
        name: 'Owner',
        capabilities: ['manage', 'assign', 'contribute', 'view'],
        baseCapability: 'manage',
      })
      .returning({ id: schema.role.id }),
  );
  await db
    .update(schema.actor)
    .set({ userId: ownerUserId, roleId: ownerRole.id })
    .where(eq(schema.actor.id, base.humanActorId));
  const teammateActor = one(
    await db
      .insert(schema.actor)
      .values({
        organizationId: base.orgId,
        kind: 'human',
        userId: teammateUserId,
        roleId: ownerRole.id,
        displayName: `Teammate ${suffix}`,
        status: 'active',
      })
      .returning(),
  );
  await grantOrgManage(db, schema, base.orgId, [base.humanActorId, teammateActor.id]);
  const teamId = `T-${suffix}`;
  const ownerSlackId = `U-OWN-${suffix}`;
  const teammateSlackId = `U-MATE-${suffix}`;
  const integrationId = await linkSlackAccounts(db, schema, {
    orgId: base.orgId,
    teamId,
    ownerActorId: base.humanActorId,
    ownerUserId,
    teammateUserId,
    ownerSlackId,
    teammateSlackId,
    suffix,
  });
  return {
    orgId: base.orgId,
    teamId,
    teamDbId: base.teamId,
    statusId: base.statusId('task', 'todo'),
    integrationId,
    ownerUserId,
    ownerActorId: base.humanActorId,
    ownerSlackId,
    teammateUserId,
    teammateActorId: teammateActor.id,
    teammateSlackId,
  };
}

export async function seedSlackTask(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  title: string,
  assigneeId: string = ws.ownerActorId,
): Promise<string> {
  const row = one(
    await db
      .insert(schema.task)
      .values({
        organizationId: ws.orgId,
        teamId: ws.teamDbId,
        statusId: ws.statusId,
        state: 'todo',
        title,
        assigneeId,
        createdBy: ws.ownerActorId,
        source: 'native',
      })
      .returning({ id: schema.task.id }),
  );
  return row.id;
}

async function seedDecisionItem(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
): Promise<{ readonly decisionSessionId: string; readonly proposalGroupId: string }> {
  const taskDecision = await seedSlackTask(db, schema, ws, 'Decision Task');
  const decisionSession = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: ws.ownerUserId,
        contextOrganizationId: ws.orgId,
        taskId: taskDecision,
        kind: 'chat',
        trigger: 'delegation',
        status: 'awaiting_approval',
        currentStep: 'Waiting for approval',
      })
      .returning({ id: schema.agentSession.id }),
  );
  const proposalGroupId = `grp-${Date.now()}`;
  await db.insert(schema.sessionActivity).values({
    sessionId: decisionSession.id,
    organizationId: null,
    type: 'action',
    approvalStatus: 'proposed',
    proposalGroupId,
    body: {
      text: 'Update task status',
      action: {
        kind: 'update_task',
        summary: 'Update task status',
        toolCall: {
          connection: 'docket',
          tool: 'update_task',
          toolUseId: 'tu-1',
          input: { taskId: taskDecision },
        },
      },
    },
  });
  return { decisionSessionId: decisionSession.id, proposalGroupId };
}

async function seedQuestionItem(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  now: Date,
): Promise<{ readonly elicitationId: string }> {
  const taskQuestion = await seedSlackTask(db, schema, ws, 'Question Task');
  const questionSession = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: ws.ownerUserId,
        contextOrganizationId: ws.orgId,
        taskId: taskQuestion,
        kind: 'chat',
        trigger: 'delegation',
        status: 'awaiting_input',
        currentStep: 'Waiting on your answer',
      })
      .returning({ id: schema.agentSession.id }),
  );
  const elicitationActivity = one(
    await db
      .insert(schema.sessionActivity)
      .values({
        sessionId: questionSession.id,
        organizationId: null,
        type: 'elicitation',
        body: { text: 'Which environment should receive the canary?' },
      })
      .returning({ id: schema.sessionActivity.id }),
  );
  const elicitation = one(
    await db
      .insert(schema.agentElicitation)
      .values({
        sessionId: questionSession.id,
        activityId: elicitationActivity.id,
        organizationId: ws.orgId,
        taskId: taskQuestion,
        askedUserId: ws.ownerUserId,
        question: 'Which environment should receive the canary?',
        actionSummary: 'Choose canary environment',
        spec: {
          kind: 'text',
          multiline: false,
          minLength: null,
          maxLength: null,
          placeholder: 'staging or prod',
        },
        status: 'pending',
        timeSensitive: true,
        expiresAt: new Date(now.getTime() + 60 * 60_000),
      })
      .returning({ id: schema.agentElicitation.id }),
  );
  return { elicitationId: elicitation.id };
}

async function seedReviewAndBlockedClaims(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  now: Date,
): Promise<{
  readonly reviewClaimId: string;
  readonly blockedClaimId: string;
  readonly blockedTaskId: string;
}> {
  const taskReview = await seedSlackTask(db, schema, ws, 'Review Task');
  const taskBlocked = await seedSlackTask(db, schema, ws, 'Blocked Task');
  const reviewClaim = one(
    await db
      .insert(schema.workClaim)
      .values({
        organizationId: ws.orgId,
        taskId: taskReview,
        claimantActorId: ws.teammateActorId,
        clientName: 'Claude Code',
        claimedAt: new Date(now.getTime() - 40 * 60_000),
        lastActivityAt: new Date(now.getTime() - 30 * 60_000),
        releasedAt: new Date(now.getTime() + 10_000),
        outcome: 'needs_review',
        summary: 'Drafted launch deck and attached figures.',
      })
      .returning({ id: schema.workClaim.id }),
  );
  const blockedClaim = one(
    await db
      .insert(schema.workClaim)
      .values({
        organizationId: ws.orgId,
        taskId: taskBlocked,
        claimantActorId: ws.teammateActorId,
        clientName: 'Codex Runner',
        claimedAt: new Date(now.getTime() - 25 * 60_000),
        lastActivityAt: new Date(now.getTime() - 20 * 60_000),
        releasedAt: new Date(now.getTime() + 20_000),
        outcome: 'blocked',
        blockerReason: 'Which API region should the migration target?',
        summary: 'Prepared migration script.',
      })
      .returning({ id: schema.workClaim.id }),
  );
  return {
    reviewClaimId: reviewClaim.id,
    blockedClaimId: blockedClaim.id,
    blockedTaskId: taskBlocked,
  };
}

async function seedContextRequestItem(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  now: Date,
): Promise<{ readonly contextRequestId: string }> {
  const taskContext = await seedSlackTask(
    db,
    schema,
    ws,
    'Context Source Task',
    ws.teammateActorId,
  );
  const teammateReviewClaim = one(
    await db
      .insert(schema.workClaim)
      .values({
        organizationId: ws.orgId,
        taskId: taskContext,
        claimantActorId: ws.ownerActorId,
        clientName: 'Claude Code',
        claimedAt: new Date(now.getTime() - 15 * 60_000),
        lastActivityAt: new Date(now.getTime() - 10 * 60_000),
        releasedAt: new Date(now.getTime() + 30_000),
        outcome: 'needs_review',
        summary: 'Pricing sheet review.',
      })
      .returning({ id: schema.workClaim.id }),
  );
  const contextHold = one(
    await db
      .insert(schema.needsYouHold)
      .values({
        ownerUserId: ws.teammateUserId,
        itemKey: `review:${teammateReviewClaim.id}`,
        contextTarget: 'member',
        askedActorId: ws.ownerActorId,
        note: 'Does this match Q1 discount rules?',
        waitUntil: new Date(now.getTime() + 12 * 60 * 60_000),
      })
      .returning({ id: schema.needsYouHold.id }),
  );
  return { contextRequestId: contextHold.id };
}

export async function seedAllFiveNeedsYouKinds(
  db: typeof DbModule.db,
  schema: typeof DbModule,
  ws: SeededSlackWorkspace,
  now: Date,
): Promise<SeededNeedsYouItems> {
  const [decision, question, claims, context] = await Promise.all([
    seedDecisionItem(db, schema, ws),
    seedQuestionItem(db, schema, ws, now),
    seedReviewAndBlockedClaims(db, schema, ws, now),
    seedContextRequestItem(db, schema, ws, now),
  ]);
  return { ...decision, ...question, ...claims, ...context };
}
