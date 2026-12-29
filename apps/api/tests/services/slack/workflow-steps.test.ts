/**
 * `@docket/api` — tests for paid-gated Slack Workflow Builder custom steps.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import { TeamId } from '@docket/identity-access/ids';
import { ProcessDefinitionId } from '@docket/work/ids';
import type * as SlackEntitlements from '../../../src/lib/slack-entitlements';

const { assertSlackFeatureAllowed } = vi.hoisted(() => ({
  assertSlackFeatureAllowed: vi.fn(),
}));

vi.mock('../../../src/lib/slack-entitlements', async (importOriginal) => {
  const actual = await importOriginal<typeof SlackEntitlements>();
  return {
    ...actual,
    assertSlackFeatureAllowed,
  };
});

import type { ProcessTrigger } from '../../../src/contracts/recurrence';
import {
  CapabilityError,
  ConflictError,
  ProductRequiredError,
  ValidationError,
} from '../../../src/error';
import { createPublishedProcessDefinition } from '../../../src/lib/recurrence/process-definition';
import { createRecurrenceSeries } from '../../../src/lib/recurrence/series';
import type {
  executeCreateWorkItemStep as ExecuteCreateWorkItemStep,
  executeRequestDecisionStep as ExecuteRequestDecisionStep,
  executeStartProcessStep as ExecuteStartProcessStep,
} from '../../../src/services/slack/workflow-steps';
import { grantProcessAuthor } from '../../recurrence/work-template-legacy-fixture';
import { getDb, one, seedBaseOrg, seedUserWithHub } from '../../support/routes-harness';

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

async function seedProcessSeries(
  orgId: string,
  teamId: string,
  actorId: string,
  trigger: ProcessTrigger = { kind: 'manual' },
  shouldGrantAuthor = true,
): Promise<{ seriesId: string }> {
  if (shouldGrantAuthor) await grantProcessAuthor(db, orgId, actorId);
  const process = await createPublishedProcessDefinition(db, {
    organizationId: orgId,
    actorId,
    definition: {
      name: `Release Checklist ${trigger.kind}`,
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
      name: `Release Run ${trigger.kind}`,
      trigger,
    },
  });
  return { seriesId: series.id };
}

describe('Slack Workflow Builder steps — plan gating and permissions', () => {
  it('rejects all three steps for Free orgs via assertSlackFeatureAllowed', async () => {
    const org = await seedBaseOrg(db, schema);
    assertSlackFeatureAllowed.mockRejectedValue(new ProductRequiredError());

    await expect(
      executeCreateWorkItemStep(
        { organizationId: org.orgId, actorId: org.humanActorId, title: 'Ship docs' },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ProductRequiredError);

    await expect(
      executeStartProcessStep(
        { organizationId: org.orgId, actorId: org.humanActorId, seriesId: 'ser_1' },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ProductRequiredError);

    await expect(
      executeRequestDecisionStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          askedActorId: 'act_other',
          title: 'Approve banner',
          note: 'Confirm copy before launch.',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ProductRequiredError);

    expect(assertSlackFeatureAllowed).toHaveBeenCalledWith(org.orgId, 'workflow_steps', db);
    expect(assertSlackFeatureAllowed).toHaveBeenCalledTimes(3);
  });

  it('validates step inputs with Zod and rejects invalid payloads', async () => {
    const org = await seedBaseOrg(db, schema);

    await expect(
      executeCreateWorkItemStep(
        { organizationId: org.orgId, actorId: org.humanActorId, title: '   ' },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      executeStartProcessStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          seriesId: 'ser_1',
          scheduledFor: 'not-a-date',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    await expect(
      executeRequestDecisionStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          askedActorId: 'act_2',
          title: 'Approve',
          note: '',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('rejects callers who are not active members of the target organization', async () => {
    const org = await seedBaseOrg(db, schema);
    const foreignOrg = await seedBaseOrg(db, schema);

    await expect(
      executeCreateWorkItemStep(
        {
          organizationId: org.orgId,
          actorId: foreignOrg.humanActorId,
          title: 'Unauthorized task',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(CapabilityError);
  });
});

describe('Slack Workflow Builder steps — execution', () => {
  it('executes create_work_item and wraps Slack descriptions as untrusted content', async () => {
    const org = await seedBaseOrg(db, schema);
    const result = await executeCreateWorkItemStep(
      {
        organizationId: org.orgId,
        actorId: org.humanActorId,
        teamId: org.teamId,
        title: 'Publish launch blog',
        description: '<!channel> Review final copy',
        priority: 'high',
        dueDate: '2027-01-15',
        sourceTeamId: 'T_WORK',
        sourceChannelId: 'C_LAUNCH',
        sourceThreadTs: '1700009000.000100',
      },
      { database: db },
    );

    expect(result).toMatchObject({
      ok: true,
      step: 'create_work_item',
      title: 'Publish launch blog',
      message: 'Created "Publish launch blog" in Docket.',
      url: `/orgs/${org.orgId}/tasks/${result.taskId}`,
    });

    const [created] = await db.select().from(schema.task).where(eq(schema.task.id, result.taskId));
    expect(created?.priority).toBe('high');
    expect(created?.description).toContain('[channel] Review final copy');
    expect(created?.description).not.toContain('<!channel>');
  });

  it('executes start_process for active manual series and rejects calendar series', async () => {
    const org = await seedBaseOrg(db, schema);
    const manual = await seedProcessSeries(org.orgId, org.teamId, org.humanActorId, {
      kind: 'manual',
    });

    const today = new Date().toISOString().slice(0, 10);
    const first = await executeStartProcessStep(
      {
        organizationId: org.orgId,
        actorId: org.humanActorId,
        seriesId: manual.seriesId,
        scheduledFor: today,
        occurrenceKey: 'slack_wf:run_1',
      },
      { database: db },
    );
    expect(first).toMatchObject({
      ok: true,
      step: 'start_process',
      seriesId: manual.seriesId,
      message: 'Started the process in Docket.',
      url: `/orgs/${org.orgId}/templates`,
    });

    // Re-running with the same occurrenceKey converges on the same occurrence.
    const second = await executeStartProcessStep(
      {
        organizationId: org.orgId,
        actorId: org.humanActorId,
        seriesId: manual.seriesId,
        scheduledFor: today,
        occurrenceKey: 'slack_wf:run_1',
      },
      { database: db },
    );
    expect(second.occurrenceId).toBe(first.occurrenceId);

    const calendarSeries = await seedProcessSeries(
      org.orgId,
      org.teamId,
      org.humanActorId,
      {
        kind: 'calendar',
        schedule: {
          kind: 'daily',
          interval: 1,
          startDate: '2026-12-01',
          timezone: 'America/Los_Angeles',
          end: { kind: 'after_count', count: 3 },
        },
        missedPolicy: 'skip',
        materialization: { horizonDays: 2, minimumOccurrences: 1 },
      },
      false,
    );
    await expect(
      executeStartProcessStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          seriesId: calendarSeries.seriesId,
          scheduledFor: today,
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ConflictError);
  });

  it('executes request_needs_you_decision and rejects self-requests', async () => {
    const org = await seedBaseOrg(db, schema);
    const requesterUserId = await seedUserWithHub(db, schema, 'Requester');
    const teammateUserId = await seedUserWithHub(db, schema, 'Teammate');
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
          displayName: 'Teammate',
          status: 'active',
        })
        .returning({ id: schema.actor.id }),
    );

    await expect(
      executeRequestDecisionStep(
        {
          organizationId: org.orgId,
          actorId: org.humanActorId,
          askedActorId: org.humanActorId,
          title: 'Self approve',
          note: 'Cannot ask myself.',
        },
        { database: db },
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    const result = await executeRequestDecisionStep(
      {
        organizationId: org.orgId,
        actorId: org.humanActorId,
        askedActorId: teammate.id,
        title: 'Approve event budget',
        note: 'Need sign-off before booking the venue.',
      },
      { database: db, now: new Date('2026-12-28T16:00:00Z') },
    );

    expect(result).toMatchObject({
      ok: true,
      step: 'request_needs_you_decision',
      askedActorId: teammate.id,
      message: 'Sent the request to Needs you.',
      url: '/today',
    });

    const [hold] = await db
      .select()
      .from(schema.needsYouHold)
      .where(eq(schema.needsYouHold.id, result.requestId));
    expect(hold).toMatchObject({
      ownerUserId: requesterUserId,
      contextTarget: 'member',
      askedActorId: teammate.id,
      note: 'Approve event budget\n\nNeed sign-off before booking the venue.',
    });

    const notifs = await db
      .select()
      .from(schema.notification)
      .where(eq(schema.notification.userId, teammateUserId));
    expect(notifs).toHaveLength(1);
    expect(notifs[0]?.body).toMatchObject({
      title: 'You were asked for a decision',
      summary: 'Approve event budget',
    });
  });
});
