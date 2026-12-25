/**
 * `@docket/api` — deferring Needs you items and asking for context before deciding them.
 *
 * @remarks
 * Covers `POST /v1/hub/needs-you/{defer,delegate,resume,context}`: what leaves the queue, when it
 * comes back, what it carries, and that asking for context never hands over the decision or lets
 * Athena change anything. Time passes by moving stored instants into the past.
 */
import { and, eq } from 'drizzle-orm';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';
import type * as AgentRuntimeModule from '@docket/athena/turn';
import type * as ContainerModule from '../../src/container';
import type { HubNeedsYouItem, HubNeedsYouOut } from '../../src/contracts/hub-decisions';
import type hubRouter from '../../src/routes/hub';
import type * as HoldsModule from '../../src/services/needs-you/holds';

import {
  addMember,
  appWithSession,
  fakeSession,
  getDb,
  one,
  seedBaseOrg,
  seedPendingProposal,
  seedTask,
  seedUserWithHub,
} from '../support/routes-harness';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let hub!: typeof hubRouter;
let container!: typeof ContainerModule;
let holds!: typeof HoldsModule;
let runtime!: typeof AgentRuntimeModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  hub = (await import('../../src/routes/hub')).default;
  container = await import('../../src/container');
  holds = await import('../../src/services/needs-you/holds');
  runtime = await import('@docket/athena/turn');
});

afterEach(() => {
  vi.restoreAllMocks();
});

const HOUR = 3_600_000;
let seq = 0;

type Org = Awaited<ReturnType<typeof seedBaseOrg>>;
type Kind = HubNeedsYouItem['kind'];

/** `ms` from now, as the wire format. */
function fromNow(ms: number): string {
  return new Date(Date.now() + ms).toISOString();
}

/** One owner in one workspace with a colleague. */
interface Scene {
  readonly org: Org;
  readonly owner: string;
  readonly ownerActor: string;
  readonly colleague: string;
  readonly colleagueActor: string;
}

async function scene(): Promise<Scene> {
  const org = await seedBaseOrg(db, schema);
  const owner = await seedUserWithHub(db, schema, `Owner${String(++seq)}`);
  const colleague = await seedUserWithHub(db, schema, `Colleague${String(++seq)}`);
  return {
    org,
    owner,
    ownerActor: await addMember(db, schema, org.orgId, owner, 'owner'),
    colleague,
    colleagueActor: await addMember(db, schema, org.orgId, colleague),
  };
}

/** The caller's whole queue. */
async function queue(userId: string): Promise<HubNeedsYouItem[]> {
  const res = await appWithSession(hub, fakeSession(userId)).request('/needs-you');
  expect(res.status).toBe(200);
  return ((await res.json()) as HubNeedsYouOut).items;
}

/** The only item in the caller's queue, which must be of `kind`. */
async function only<K extends Kind>(
  userId: string,
  kind: K,
): Promise<Extract<HubNeedsYouItem, { kind: K }>> {
  const items = await queue(userId);
  expect(items.map((item) => item.kind)).toEqual([kind]);
  return items[0] as Extract<HubNeedsYouItem, { kind: K }>;
}

/** Call one of the Needs you actions. */
async function actRaw(userId: string, action: string, body: unknown): Promise<Response> {
  return appWithSession(hub, fakeSession(userId)).request(`/needs-you/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

async function act(userId: string, action: string, body: unknown): Promise<number> {
  return (await actRaw(userId, action, body)).status;
}

/** An Athena proposal waiting on the owner, about a Task; returns its reference. */
async function decision({ org, owner }: Scene) {
  const work = await seedTask(db, schema, org.statusId, {
    organizationId: org.orgId,
    teamId: org.teamId,
    title: 'Renew the domain',
    state: 'todo',
  });
  const sessionId = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: owner,
        contextOrganizationId: org.orgId,
        taskId: work.id,
        trigger: 'delegation',
        status: 'awaiting_approval',
      })
      .returning({ id: schema.agentSession.id }),
  ).id;
  await seedPendingProposal(db, schema, { sessionId, summary: 'Pay $40 for one year' });
  return { kind: 'decision' as const, sessionId, proposalGroupId: 'g1' };
}

/** A question to the owner that expires in `expiresInMs`; returns its reference. */
async function question({ org, owner }: Scene, expiresInMs: number) {
  const work = await seedTask(db, schema, org.statusId, {
    organizationId: org.orgId,
    teamId: org.teamId,
    title: 'Book the venue',
    state: 'todo',
  });
  const sessionId = one(
    await db
      .insert(schema.agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: owner,
        contextOrganizationId: org.orgId,
        trigger: 'delegation',
        status: 'awaiting_input',
      })
      .returning({ id: schema.agentSession.id }),
  ).id;
  const activityId = one(
    await db
      .insert(schema.sessionActivity)
      .values({ sessionId, type: 'elicitation', body: {} })
      .returning({ id: schema.sessionActivity.id }),
  ).id;
  const elicitationId = one(
    await db
      .insert(schema.agentElicitation)
      .values({
        sessionId,
        activityId,
        organizationId: org.orgId,
        askedUserId: owner,
        taskId: work.id,
        question: 'Which hall?',
        actionSummary: 'Book it',
        spec: { kind: 'confirm', confirmLabel: 'Yes', declineLabel: 'No' },
        expiresAt: new Date(Date.now() + expiresInMs),
      })
      .returning({ id: schema.agentElicitation.id }),
  ).id;
  return { kind: 'question' as const, elicitationId };
}

/** Move one of the owner's stored return times into the past. */
async function elapse(owner: string, field: 'deferredUntil' | 'waitUntil'): Promise<void> {
  await db
    .update(schema.needsYouHold)
    .set({ [field]: new Date(Date.now() - 1000) })
    .where(eq(schema.needsYouHold.ownerUserId, owner));
}

/** Answer Athena's next turns with a script, recording which tools she was offered. */
function scriptAthena(script: readonly AgentRuntimeModule.ScriptedTurn[]): { tools: string[][] } {
  const mock = new runtime.MockAgentTurnRuntime({ script });
  const seen: { tools: string[][] } = { tools: [] };
  vi.spyOn(container.getContainer().agentTurn, 'streamTurn').mockImplementation((input) => {
    seen.tools.push(input.tools.map((tool) => tool.name));
    return mock.streamTurn(input);
  });
  return seen;
}

/** A closing message from Athena. */
function closing(text: string): AgentRuntimeModule.ScriptedTurn {
  return {
    message: { role: 'assistant', content: [{ type: 'text', text }] },
    stopReason: 'end_turn',
  };
}

describe('POST /hub/needs-you/deferrals', () => {
  it('hides the item from its owner until the time, then returns it with its defer count', async () => {
    const s = await scene();
    const item = await decision(s);

    const res = await actRaw(s.owner, 'deferrals', { item, until: fromNow(HOUR) });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      deferCount: 1,
      friction: { level: 'none', itemDeferrals: 1, recentDecisionDeferrals: 1 },
    });
    expect(await queue(s.owner)).toEqual([]);

    await elapse(s.owner, 'deferredUntil');
    expect(await only(s.owner, 'decision')).toMatchObject({
      sessionId: item.sessionId,
      context: null,
      contextUnavailable: false,
      deferCount: 1,
    });
  });

  it('requires a reason from the third deferral of the same item and keeps it private', async () => {
    const s = await scene();
    const item = await decision(s);

    expect(await act(s.owner, 'deferrals', { item, until: fromNow(HOUR) })).toBe(200);
    expect(await act(s.owner, 'returns', { item })).toBe(204);
    const second = await actRaw(s.owner, 'deferrals', { item, until: fromNow(HOUR) });
    expect(second.status).toBe(200);
    expect(await second.json()).toMatchObject({
      deferCount: 2,
      friction: { level: 'none', itemDeferrals: 2 },
    });
    expect(await act(s.owner, 'returns', { item })).toBe(204);
    expect(await only(s.owner, 'decision')).toMatchObject({ deferCount: 2 });

    const refused = await actRaw(s.owner, 'deferrals', { item, until: fromNow(HOUR) });
    expect(refused.status).toBe(409);
    expect(await refused.json()).toMatchObject({ code: 'defer_reason_required' });
    expect(await only(s.owner, 'decision')).toMatchObject({ deferCount: 2 });

    const accepted = await actRaw(s.owner, 'deferrals', {
      item,
      until: fromNow(HOUR),
      reason: { kind: 'needs_info', note: 'Waiting on budget approval.' },
    });
    expect(accepted.status).toBe(200);
    expect(await accepted.json()).toMatchObject({
      deferCount: 3,
      friction: { level: 'reason_required', itemDeferrals: 3 },
    });
    expect(await queue(s.owner)).toEqual([]);
    const hold = one(
      await db
        .select()
        .from(schema.needsYouHold)
        .where(eq(schema.needsYouHold.ownerUserId, s.owner)),
    );
    expect(hold.lastDeferReason).toBe('Needs more information. Waiting on budget approval.');
  });

  it('warns from the third distinct item deferred within 24 hours', async () => {
    const s = await scene();
    const first = await decision(s);
    const second = await decision(s);
    const third = await decision(s);

    const r1 = await actRaw(s.owner, 'deferrals', { item: first, until: fromNow(HOUR) });
    expect(await r1.json()).toMatchObject({
      friction: { level: 'none', recentDecisionDeferrals: 1 },
    });
    const r2 = await actRaw(s.owner, 'deferrals', { item: second, until: fromNow(HOUR) });
    expect(await r2.json()).toMatchObject({
      friction: { level: 'none', recentDecisionDeferrals: 2 },
    });
    const r3 = await actRaw(s.owner, 'deferrals', { item: third, until: fromNow(HOUR) });
    expect(r3.status).toBe(200);
    expect(await r3.json()).toMatchObject({
      deferCount: 1,
      friction: { level: 'warn', itemDeferrals: 1, recentDecisionDeferrals: 3 },
    });
  });

  it('refuses a past time, and a time at or after a question expires', async () => {
    const s = await scene();
    const item = await question(s, 2 * HOUR);

    expect(await act(s.owner, 'deferrals', { item, until: fromNow(-1000) })).toBe(422);
    expect(await act(s.owner, 'deferrals', { item, until: fromNow(3 * HOUR) })).toBe(422);
    await only(s.owner, 'question');
    expect(await act(s.owner, 'deferrals', { item, until: fromNow(HOUR) })).toBe(200);
    expect(await queue(s.owner)).toEqual([]);
  });

  it('returns 404 for something that is not waiting on the caller', async () => {
    const s = await scene();
    const item = await decision(s);
    expect(await act(s.colleague, 'deferrals', { item, until: fromNow(HOUR) })).toBe(404);
    await only(s.owner, 'decision');
  });

  it('comes back at once when undone, and undoing nothing is harmless', async () => {
    const s = await scene();
    const item = await decision(s);
    expect(await act(s.owner, 'returns', { item })).toBe(204);
    await act(s.owner, 'deferrals', { item, until: fromNow(HOUR) });
    expect(await act(s.owner, 'returns', { item })).toBe(204);
    await only(s.owner, 'decision');
  });
});

describe('asking Athena for context', () => {
  it('returns the item with what she found and the links she cited', async () => {
    const s = await scene();
    const item = await decision(s);
    const seen = scriptAthena([
      closing('It lapses Friday. See [the invoice](https://example.com/i/9).'),
    ]);

    expect(
      await act(s.owner, 'delegations', { item, to: { kind: 'athena' }, note: 'Is it urgent?' }),
    ).toBe(204);

    expect(await only(s.owner, 'decision')).toMatchObject({
      context: {
        from: { actorId: null, name: 'Athena' },
        summary: 'It lapses Friday. See [the invoice](https://example.com/i/9).',
        sources: [{ title: 'the invoice', url: 'https://example.com/i/9' }],
      },
      contextUnavailable: false,
    });
    const offered = seen.tools[0] ?? [];
    expect(offered).toContain('get_tasks');
    expect(offered).not.toContain('update');
    expect(offered).not.toContain('ask_user');
  });

  it('records no action and says context is unavailable when she tries to change something', async () => {
    const s = await scene();
    const item = await decision(s);
    scriptAthena([
      {
        message: {
          role: 'assistant',
          content: [
            { type: 'tool_use', id: 'toolu_write', name: 'capture', input: { text: 'Sneaky' } },
          ],
        },
        stopReason: 'tool_use',
      },
    ]);

    await act(s.owner, 'delegations', { item, to: { kind: 'athena' } });

    const hold = one(
      await db
        .select()
        .from(schema.needsYouHold)
        .where(eq(schema.needsYouHold.ownerUserId, s.owner)),
    );
    const actions = await db
      .select()
      .from(schema.sessionActivity)
      .where(
        and(
          eq(schema.sessionActivity.sessionId, hold.sessionId ?? ''),
          eq(schema.sessionActivity.type, 'action'),
        ),
      );
    expect(actions).toEqual([]);
    expect(await only(s.owner, 'decision')).toMatchObject({
      context: null,
      contextUnavailable: true,
    });
  });
});

describe('asking a person for context', () => {
  it('asks them, waits, and brings their answer back without giving them the decision', async () => {
    const s = await scene();
    const item = await decision(s);

    expect(
      await act(s.owner, 'delegations', {
        item,
        to: { kind: 'member', actorId: s.colleagueActor },
        note: 'Do we still use it?',
      }),
    ).toBe(204);
    expect(await queue(s.owner)).toEqual([]);
    const request = await only(s.colleague, 'context_request');
    expect(request).toMatchObject({
      from: { actorId: s.ownerActor },
      title: 'Renew the domain',
      detail: 'Pay $40 for one year',
      note: 'Do we still use it?',
    });

    expect(
      await act(s.colleague, 'context', { requestId: request.requestId, summary: 'Yes, daily.' }),
    ).toBe(204);
    expect(await queue(s.colleague)).toEqual([]);
    expect(await only(s.owner, 'decision')).toMatchObject({
      context: { from: { actorId: s.colleagueActor }, summary: 'Yes, daily.', sources: [] },
    });
    expect(
      await act(s.colleague, 'context', { requestId: request.requestId, summary: 'Again' }),
    ).toBe(404);
    const told = await db.select().from(schema.notification);
    expect(told.filter((n) => n.userId === s.colleague)).toHaveLength(1);
    expect(told.filter((n) => n.userId === s.owner)).toHaveLength(1);
  });

  it('returns the item without context after the wait, and still accepts a late answer', async () => {
    const s = await scene();
    const item = await decision(s);
    const to = { kind: 'member', actorId: s.colleagueActor };
    await act(s.owner, 'delegations', { item, to });
    expect(await act(s.owner, 'delegations', { item, to })).toBe(409);

    await elapse(s.owner, 'waitUntil');
    expect(await only(s.owner, 'decision')).toMatchObject({ contextUnavailable: true });
    const { requestId } = await only(s.colleague, 'context_request');
    await act(s.colleague, 'context', { requestId, summary: 'Late, but yes.' });
    expect(await only(s.owner, 'decision')).toMatchObject({
      context: { summary: 'Late, but yes.' },
      contextUnavailable: false,
    });
  });

  it('comes back before a question expires', async () => {
    const s = await scene();
    const item = await question(s, 2 * HOUR);
    await act(s.owner, 'delegations', { item, to: { kind: 'member', actorId: s.colleagueActor } });
    const hold = one(
      await db
        .select()
        .from(schema.needsYouHold)
        .where(eq(schema.needsYouHold.ownerUserId, s.owner)),
    );
    expect(hold.waitUntil?.getTime()).toBeLessThan(Date.now() + 1.1 * HOUR);
  });

  it('withdraws the request when the owner brings the item back or settles it', async () => {
    const s = await scene();
    const item = await decision(s);
    const to = { kind: 'member', actorId: s.colleagueActor };
    await act(s.owner, 'delegations', { item, to });
    await act(s.owner, 'returns', { item });
    expect(await queue(s.colleague)).toEqual([]);
    expect(await only(s.owner, 'decision')).toMatchObject({ contextUnavailable: false });

    await act(s.owner, 'delegations', { item, to });
    await only(s.colleague, 'context_request');
    await db
      .update(schema.agentSession)
      .set({ status: 'completed' })
      .where(eq(schema.agentSession.id, item.sessionId));
    expect(await queue(s.colleague)).toEqual([]);
  });

  it('lets the person asked defer the request without seeing the asker defer count', async () => {
    const s = await scene();
    const item = await decision(s);
    await act(s.owner, 'deferrals', { item, until: fromNow(HOUR) });
    await act(s.owner, 'returns', { item });
    await act(s.owner, 'delegations', { item, to: { kind: 'member', actorId: s.colleagueActor } });
    const request = await only(s.colleague, 'context_request');
    expect(request.deferCount).toBe(0);
    const ref = { kind: 'context_request', requestId: request.requestId };
    expect(await act(s.colleague, 'deferrals', { item: ref, until: fromNow(HOUR) })).toBe(200);
    expect(await queue(s.colleague)).toEqual([]);
    expect(await act(s.colleague, 'returns', { item: ref })).toBe(204);
    expect((await only(s.colleague, 'context_request')).deferCount).toBe(1);
  });

  it('refuses the caller, an outsider, and someone who cannot see the task', async () => {
    const s = await scene();
    const other = await scene();
    const item = await decision(s);
    const ask = (actorId: string) =>
      act(s.owner, 'delegations', { item, to: { kind: 'member', actorId } });
    expect(await ask(s.ownerActor)).toBe(422);
    expect(await ask(other.colleagueActor)).toBe(422);
    const { id: roleId } = one(
      await db
        .insert(schema.role)
        .values({
          organizationId: s.org.orgId,
          key: 'restricted',
          name: 'Restricted',
          capabilities: ['contribute'],
          defaultVisibility: 'private',
        })
        .returning({ id: schema.role.id }),
    );
    await db.update(schema.actor).set({ roleId }).where(eq(schema.actor.id, s.colleagueActor));
    expect(await ask(s.colleagueActor)).toBe(422);
    expect(await queue(s.colleague)).toEqual([]);
  });
});

describe('sweepNeedsYouHolds', () => {
  it('deletes holds untouched for a month and keeps recent ones', async () => {
    const s = await scene();
    const until = fromNow(HOUR);
    await act(s.owner, 'deferrals', { item: await decision(s), until });
    await holds.sweepNeedsYouHolds(new Date(Date.now() + 29 * 24 * HOUR));
    expect(await queue(s.owner)).toEqual([]);
    expect(await holds.sweepNeedsYouHolds(new Date(Date.now() + 31 * 24 * HOUR))).toBeGreaterThan(
      0,
    );
    await only(s.owner, 'decision');
  });
});
