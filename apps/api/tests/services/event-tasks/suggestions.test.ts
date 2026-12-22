/** Athena's extra tasks for an event wait in Needs you, and her session can do nothing else. */
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as AgentRuntimeModule from '@docket/athena/turn';
import type * as ContainerModule from '../../../src/container';
import type { flushDeferredWork as FlushDeferredWork } from '../../../src/lib/after-response';
import type hubRouter from '../../../src/routes/hub';
import type meAthenaRouter from '../../../src/routes/me-athena';
import type * as Templates from '../../../src/services/event-tasks/templates';
import {
  dueTasks,
  providerEvent,
  seedOwner,
  taskNamed,
  type CalendarOwner,
} from '../../support/event-task-fixtures';
import { appWithSession, fakeSession, one } from '../../support/routes-harness';

let runtime: typeof AgentRuntimeModule;
let container: typeof ContainerModule;
let hub: typeof hubRouter;
let athena: typeof meAthenaRouter;
let templates: typeof Templates;
let flushDeferredWork: typeof FlushDeferredWork;

beforeAll(async () => {
  container = await import('../../../src/container');
  runtime = await import('@docket/athena/turn');
  hub = (await import('../../../src/routes/hub')).default;
  athena = (await import('../../../src/routes/me-athena')).default;
  templates = await import('../../../src/services/event-tasks/templates');
  ({ flushDeferredWork } = await import('../../../src/lib/after-response'));
});

afterEach(() => {
  vi.restoreAllMocks();
});

/** What Athena was offered and told on each turn. */
interface Seen {
  readonly tools: string[][];
  readonly prompts: string[];
}

/** Answer Athena's turns with one tool call, then a closing message. */
function scriptCall(name: string, input: unknown): Seen {
  const seen: Seen = { tools: [], prompts: [] };
  const mock = new runtime.MockAgentTurnRuntime({
    script: [
      {
        message: { role: 'assistant', content: [{ type: 'tool_use', id: 'toolu_1', name, input }] },
        stopReason: 'tool_use',
      },
      {
        message: { role: 'assistant', content: [{ type: 'text', text: 'Done.' }] },
        stopReason: 'end_turn',
      },
    ],
  });
  vi.spyOn(container.getContainer().agentTurn, 'streamTurn').mockImplementation((turn) => {
    seen.tools.push(turn.tools.map((tool) => tool.name));
    seen.prompts.push(JSON.stringify(turn.messages));
    return mock.streamTurn(turn);
  });
  return seen;
}

/** The plan Athena is asked for: the event's own task, and one suggestion under it. */
function suggestedPlan(orgId: string) {
  const withoutTemplateReason = 'A one-off suggestion for this event.';
  return {
    orgId,
    items: [
      { ref: 'event', kind: 'task', title: 'Attend Spring Fundraiser', withoutTemplateReason },
      {
        ref: 'impression',
        kind: 'task',
        parent: 'event',
        title: 'Pick three people to meet',
        description: 'Read the guest list and choose one question for each.',
        dueDate: '2035-01-16',
        withoutTemplateReason,
      },
    ],
  };
}

/** Let Athena act without asking, which must make no difference here. */
async function letAthenaActFreely(owner: CalendarOwner): Promise<void> {
  const { db, hub: hubTable } = owner.schema;
  await db
    .update(hubTable)
    .set({ preferences: { athena: { approvalMode: 'routine_autonomy' } } })
    .where(eq(hubTable.userId, owner.userId));
}

async function suggestionSession({ schema, userId }: CalendarOwner) {
  return one(
    await schema.db
      .select()
      .from(schema.agentSession)
      .where(eq(schema.agentSession.ownerUserId, userId)),
  );
}

async function needsYou(owner: CalendarOwner): Promise<unknown> {
  const res = await appWithSession(hub, fakeSession(owner.userId)).request('/needs-you');
  expect(res.status).toBe(200);
  return res.json();
}

describe('Athena’s suggestions for an event', () => {
  it('proposes them in Needs you and changes nothing, even when she may act freely', async () => {
    const owner = await seedOwner('SuggestReader');
    await letAthenaActFreely(owner);
    await templates.setEventTaskMode(owner.userId, 'social_event', 'tasks_and_suggestions');
    const seen = scriptCall('organize', suggestedPlan(owner.orgId));

    await owner.sync([providerEvent({ description: 'Black tie. Doors at six.' })]);
    await flushDeferredWork();

    expect(await dueTasks(owner)).toHaveLength(3);
    expect(await needsYou(owner)).toMatchObject({ items: [{ kind: 'decision' }] });
    expect(seen.tools[0]).toContain('organize');
    expect(seen.tools[0]).toContain('get_tasks');
    expect(seen.tools[0]).not.toContain('update');
    expect(seen.prompts[0]).toContain('Black tie');
    expect(seen.prompts[0]).toContain('Prepare for Spring Fundraiser');
  });

  it.each([
    ['another tool', 'capture', (orgId: string) => ({ orgId, text: 'Sneaky' })],
    [
      'a project',
      'organize',
      (orgId: string) => ({
        orgId,
        items: [{ ref: 'p', kind: 'project', title: 'Gala', withoutTemplateReason: 'None fits.' }],
      }),
    ],
    [
      'a task that approval would refuse',
      'organize',
      (orgId: string) => ({ orgId, items: [{ ref: 't', kind: 'task', title: 'Buy a tie' }] }),
    ],
  ])('never offers %s to the person', async (label, tool, input) => {
    const owner = await seedOwner(`Suggest ${label}`);
    await templates.setEventTaskMode(owner.userId, 'social_event', 'tasks_and_suggestions');
    scriptCall(tool, input(owner.orgId));

    await owner.sync([providerEvent()]);
    await flushDeferredWork();

    expect(await dueTasks(owner)).toHaveLength(3);
    expect(await needsYou(owner)).toMatchObject({ items: [] });
    expect((await suggestionSession(owner)).status).toBe('failed');
  });

  it('asks nothing when only the template’s tasks are wanted, and once when resynced', async () => {
    const quiet = await seedOwner('SuggestQuiet');
    const seen = scriptCall('organize', suggestedPlan(quiet.orgId));
    await quiet.sync([providerEvent()]);
    await flushDeferredWork();
    expect(seen.tools).toEqual([]);

    const owner = await seedOwner('SuggestOnce');
    await templates.setEventTaskMode(owner.userId, 'social_event', 'tasks_and_suggestions');
    await owner.sync([providerEvent()]);
    await flushDeferredWork();
    await owner.sync([providerEvent()]);
    await flushDeferredWork();
    await suggestionSession(owner);
  });

  it('adds an approved suggestion under the event’s task', async () => {
    const owner = await seedOwner('SuggestApprover');
    await templates.setEventTaskMode(owner.userId, 'social_event', 'tasks_and_suggestions');
    scriptCall('organize', suggestedPlan(owner.orgId));
    await owner.sync([providerEvent()]);
    await flushDeferredWork();

    const session = await suggestionSession(owner);
    const { items } = (await needsYou(owner)) as { items: { proposalGroupId: string }[] };
    const approved = await appWithSession(athena, fakeSession(owner.userId)).request(
      `/sessions/${session.id}/proposals/${one(items).proposalGroupId}/decision`,
      {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ decision: 'approved' }),
      },
    );
    expect(approved.status).toBeLessThan(300);
    await flushDeferredWork();

    const root = await taskNamed(owner, 'Attend Spring Fundraiser');
    const added = await taskNamed(owner, 'Pick three people to meet');
    expect(added.parentTaskId).toBe(root.id);
    expect(await dueTasks(owner)).toHaveLength(4);
  });
});
