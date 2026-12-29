/**
 * `@docket/api` — edge-case tests for Slack Workflow Builder custom steps.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { TeamId } from '@docket/identity-access/ids';
import { ProcessDefinitionId } from '@docket/work/ids';
import type * as SlackEntitlements from '../../../src/lib/slack-entitlements';
import type * as NeedsYouActions from '../../../src/services/needs-you/actions';

const { assertSlackFeatureAllowed, delegateNeedsYouItem } = vi.hoisted(() => ({
  assertSlackFeatureAllowed: vi.fn(),
  delegateNeedsYouItem: vi.fn(),
}));

vi.mock('../../../src/lib/slack-entitlements', async (importOriginal) => {
  const actual = await importOriginal<typeof SlackEntitlements>();
  return {
    ...actual,
    assertSlackFeatureAllowed,
  };
});

vi.mock('../../../src/services/needs-you/actions', async (importOriginal) => {
  const actual = await importOriginal<typeof NeedsYouActions>();
  return {
    ...actual,
    delegateNeedsYouItem,
  };
});

import { CapabilityError, NotFoundError } from '../../../src/error';
import { createPublishedProcessDefinition } from '../../../src/lib/recurrence/process-definition';
import { createRecurrenceSeries } from '../../../src/lib/recurrence/series';
import type {
  executeCreateWorkItemStep as ExecuteCreateWorkItemStep,
  executeRequestDecisionStep as ExecuteRequestDecisionStep,
  executeStartProcessStep as ExecuteStartProcessStep,
} from '../../../src/services/slack/workflow-steps';
import { grantProcessAuthor } from '../../recurrence/work-template-legacy-fixture';
import {
  getDb,
  one,
  seedBaseOrg,
  seedProject,
  seedTask,
  seedUserWithHub,
} from '../../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let executeCreateWorkItemStep!: typeof ExecuteCreateWorkItemStep;
let executeStartProcessStep!: typeof ExecuteStartProcessStep;
let executeRequestDecisionStep!: typeof ExecuteRequestDecisionStep;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  ({ executeCreateWorkItemStep, executeStartProcessStep, executeRequestDecisionStep } =
    await import('../../../src/services/slack/workflow-steps'));
});

beforeEach(() => {
  vi.clearAllMocks();
  assertSlackFeatureAllowed.mockResolvedValue(undefined);
});

async function seedManualSeries(
  orgId: string,
  teamId: string,
  actorId: string,
): Promise<{ seriesId: string }> {
  await grantProcessAuthor(db, orgId, actorId);
  const process = await createPublishedProcessDefinition(db, {
    organizationId: orgId,
    actorId,
    definition: {
      name: 'Manual Release Checklist',
      creationMode: 'all_at_once',
      milestones: [],
      tasks: [
        {
          key: 'verify-release',
          title: 'Verify release build',
          teamId: TeamId.parse(teamId),
          priority: 'none',
          labelIds: [],
          timing: { kind: 'on_trigger' },
        },
      ],
      dependencies: [],
    },
  });
  const series = await createRecurrenceSeries(db, {
    organizationId: orgId,
    actorId,
    series: {
      processDefinitionId: ProcessDefinitionId.parse(process.definitionId),
      name: 'Manual Release Run',
      trigger: { kind: 'manual' },
    },
  });
  return { seriesId: series.id };
}

describe('Slack Workflow Builder steps — edge cases', () => {
  it('covers create_work_item landing, optional refs, raw descriptions, and missing refs', async () => {
    const org = await seedBaseOrg(db, schema);
    const proj = await seedProject(db, schema, org.statusId, {
      organizationId: org.orgId,
      name: 'Launch',
    });

    const created = await executeCreateWorkItemStep({
      organizationId: org.orgId,
      actorId: org.humanActorId,
      projectId: proj.id,
      assigneeId: org.humanActorId,
      state: 'in_progress',
      title: 'Default landing task',
      description: 'Plain unwrapped text',
    });
    expect(created.ok).toBe(true);
    const [row] = await db.select().from(schema.task).where(eq(schema.task.id, created.taskId));
    expect(row?.description).toBe('Plain unwrapped text');
    expect(row?.projectId).toBe(proj.id);
    expect(row?.assigneeId).toBe(org.humanActorId);

    const wrappedNoThread = await executeCreateWorkItemStep(
      {
        organizationId: org.orgId,
        actorId: org.humanActorId,
        teamId: org.teamId,
        title: 'Wrapped without threadTs',
        description: 'Hello from channel',
        sourceTeamId: 'T_1',
        sourceChannelId: 'C_1',
      },
      { database: db },
    );
    expect(wrappedNoThread.ok).toBe(true);

    await expect(
      executeCreateWorkItemStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          teamId: 'team_missing',
          title: 'Bad team',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      executeCreateWorkItemStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          projectId: 'proj_missing',
          title: 'Bad project',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      executeCreateWorkItemStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          assigneeId: 'act_missing',
          title: 'Bad assignee',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('covers start_process defaults and create_work_item with an org that has no teams', async () => {
    const org = await seedBaseOrg(db, schema);
    const manual = await seedManualSeries(org.orgId, org.teamId, org.humanActorId);
    const started = await executeStartProcessStep(
      { organizationId: org.orgId, actorId: org.humanActorId, seriesId: manual.seriesId },
      { database: db },
    );
    expect(started.ok).toBe(true);

    const emptyOrg = one(
      await db
        .insert(schema.organization)
        .values({ name: 'No Teams Org', slug: `no-teams-${Date.now()}` })
        .returning({ id: schema.organization.id }),
    );
    const emptyActor = one(
      await db
        .insert(schema.actor)
        .values({
          organizationId: emptyOrg.id,
          kind: 'human',
          displayName: 'Lonely Member',
          status: 'active',
        })
        .returning({ id: schema.actor.id }),
    );
    await expect(
      executeCreateWorkItemStep(
        { organizationId: emptyOrg.id, actorId: emptyActor.id, title: 'No team available' },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);
  });

  it('covers request_needs_you_decision task links, non-human callers, and itemRef delegation', async () => {
    const org = await seedBaseOrg(db, schema);
    const requesterUserId = await seedUserWithHub(db, schema, 'Delegator');
    const teammateUserId = await seedUserWithHub(db, schema, 'Delegatee');
    await db
      .update(schema.actor)
      .set({ userId: requesterUserId })
      .where(eq(schema.actor.id, org.humanActorId));
    const teammate = one(
      await db
        .insert(schema.actor)
        .values({
          organizationId: org.orgId,
          userId: teammateUserId,
          kind: 'human',
          displayName: 'Delegatee',
          status: 'active',
        })
        .returning({ id: schema.actor.id }),
    );
    const agentActor = one(
      await db
        .insert(schema.actor)
        .values({
          organizationId: org.orgId,
          kind: 'agent',
          displayName: 'Bot',
          status: 'active',
        })
        .returning({ id: schema.actor.id }),
    );
    const taskRow = await seedTask(db, schema, org.statusId, {
      organizationId: org.orgId,
      teamId: org.teamId,
      title: 'Linked task',
      state: 'todo',
      priority: 'none',
      source: 'native',
      createdBy: org.humanActorId,
    });

    await expect(
      executeRequestDecisionStep(
        {
          organizationId: org.orgId,
          actorId: agentActor.id,
          askedActorId: teammate.id,
          title: 'Agent asks',
          note: 'Not allowed.',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(CapabilityError);

    await expect(
      executeRequestDecisionStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          askedActorId: teammate.id,
          taskId: 'task_missing',
          title: 'Missing task',
          note: 'Should fail.',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(NotFoundError);

    const linked = await executeRequestDecisionStep(
      {
        organizationId: org.orgId,
        actorId: org.humanActorId,
        askedActorId: teammate.id,
        taskId: taskRow.id,
        waitHours: 48,
        title: 'Task review',
        note: 'Please check this task.',
      },
      { database: db },
    );
    expect(linked.ok).toBe(true);

    delegateNeedsYouItem.mockResolvedValue(undefined);
    const refs = [
      { kind: 'decision' as const, sessionId: schema.genId(), proposalGroupId: 'grp_1' },
      { kind: 'question' as const, elicitationId: 'eli_1' },
      { kind: 'review' as const, claimId: 'clm_1' },
      { kind: 'blocked' as const, claimId: 'clm_2' },
    ];
    for (const itemRef of refs) {
      const delegated = await executeRequestDecisionStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          askedActorId: teammate.id,
          title: `Delegate ${itemRef.kind}`,
          note: 'Please weigh in.',
          itemRef,
        },
        { database: db },
      );
      expect(delegated.ok).toBe(true);
    }
    expect(delegateNeedsYouItem).toHaveBeenCalledTimes(4);
  });
});
