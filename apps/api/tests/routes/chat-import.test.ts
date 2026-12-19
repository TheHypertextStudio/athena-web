/** Import from chat: a pasted chatbot answer becomes a plan draft, and committing creates it. */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { CHAT_IMPORT_PROSE_READ_LIMIT } from '@docket/work/chat-import-contract';
import type { PlanCommitOut, PlanDraftOut } from '@docket/work/plan-draft-contract';

import {
  addMember,
  appWithActor,
  appWithSession,
  fakeSession,
  getDb,
  seedBaseOrg,
  seedUserWithHub,
} from '../support/routes-harness';
import type chatImportRouter from '../../src/routes/chat-import';
import type mePlansRouter from '../../src/routes/me-plans';
import type meAthenaChangesRouter from '../../src/routes/me-athena-undo';

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let importRouter!: typeof chatImportRouter;
let plansRouter!: typeof mePlansRouter;
let undoRouter!: typeof meAthenaChangesRouter;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  importRouter = (await import('../../src/routes/chat-import')).default;
  plansRouter = (await import('../../src/routes/me-plans')).default;
  undoRouter = (await import('../../src/routes/me-athena-undo')).default;
});

const J = { 'content-type': 'application/json' };

async function seedOwner() {
  const base = await seedBaseOrg(db, schema);
  const userId = await seedUserWithHub(db, schema, 'Importer');
  const actorId = await addMember(db, schema, base.orgId, userId, 'owner');
  await db
    .insert(schema.teamMember)
    .values({ organizationId: base.orgId, teamId: base.teamId, actorId });
  await db.insert(schema.grant).values({
    organizationId: base.orgId,
    subjectKind: 'actor',
    subjectId: actorId,
    resourceKind: 'organization',
    resourceId: base.orgId,
    capabilities: ['contribute'],
    effect: 'allow',
    cascades: true,
  });
  await db
    .insert(schema.label)
    .values({ organizationId: base.orgId, name: 'Writing', color: '#888' });
  const session = fakeSession(userId);
  return {
    orgId: base.orgId,
    userId,
    importApp: appWithActor(importRouter, base.orgId, ['contribute'], actorId, session),
    plans: appWithSession(plansRouter, session),
    undo: appWithSession(undoRouter, session),
  };
}

const answer = (json: unknown) =>
  `We settled the launch plan.\n\n\`\`\`docket-import\n${JSON.stringify(json)}\n\`\`\`\n`;

const block = {
  format: 'docket-import/1',
  title: 'Beta launch',
  context: 'Ship the beta Friday; testers get an email first.',
  items: [
    { id: 'p1', kind: 'project', title: 'Release' },
    {
      id: 't1',
      kind: 'task',
      title: 'Write release notes',
      parent: 'p1',
      labels: ['writing', 'docs'],
    },
    { id: 't2', kind: 'task', title: 'Publish build', parent: 'p1', dependsOn: ['t1'] },
    { id: 't3', kind: 'task', title: 'Email testers', estimateMinutes: 20 },
  ],
};

async function paste(app: ReturnType<typeof appWithActor>, text: string) {
  return app.request('/', { method: 'POST', headers: J, body: JSON.stringify({ text }) });
}

describe('POST /v1/orgs/:orgId/chat-import', () => {
  it('drafts every item with its hierarchy and dependencies, and creates nothing yet', async () => {
    const owner = await seedOwner();
    const res = await paste(owner.importApp, answer(block));
    expect(res.status).toBe(200);
    const result = (await res.json()) as { planId: string; source: string; items: number };
    expect(result).toMatchObject({ source: 'block', items: 4 });

    const plan = (await (await owner.plans.request(`/${result.planId}`)).json()) as PlanDraftOut;
    const node = (ref: string) => plan.document.nodes.find((entry) => entry.ref === ref);
    expect(node('chat-import')?.fields.description).toBe(block.context);
    expect(node('p1')?.parentRef).toBe('chat-import');
    expect(node('t1')?.parentRef).toBe('p1');
    expect(node('t1')?.fields.labelIds).toHaveLength(1);
    expect(node('t1')?.fields.description).toContain('Labels from chat: docs');
    expect(node('t3')?.parentRef).toBe('chat-import-tasks');
    expect(node('t3')?.fields.description).toContain('Estimate: 20 minutes');
    expect(plan.document.edges).toEqual([{ fromRef: 't1', toRef: 't2', kind: 'blocks' }]);
    expect(plan.document.nodes.every((entry) => entry.status === 'draft')).toBe(true);
    const tasks = await db
      .select()
      .from(schema.task)
      .where(eq(schema.task.organizationId, owner.orgId));
    expect(tasks).toHaveLength(0);
  });

  it('commits the draft as one change set that undo reverses', async () => {
    const owner = await seedOwner();
    const { planId } = (await (await paste(owner.importApp, answer(block))).json()) as {
      planId: string;
    };
    const committed = await owner.plans.request(`/${planId}/commit`, {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ refs: ['t1', 't2', 't3'] }),
    });
    expect(committed.status).toBe(200);
    const out = (await committed.json()) as PlanCommitOut;
    expect(out.createdCounts.tasks).toBe(3);
    const titles = async () =>
      (
        await db
          .select({ title: schema.task.title, archivedAt: schema.task.archivedAt })
          .from(schema.task)
          .where(eq(schema.task.organizationId, owner.orgId))
      ).filter((row) => row.archivedAt === null);
    expect((await titles()).map((row) => row.title).sort()).toEqual([
      'Email testers',
      'Publish build',
      'Write release notes',
    ]);

    const undone = await owner.undo.request(`/${out.changeSetId ?? ''}/undo`, { method: 'POST' });
    expect(undone.status).toBe(200);
    expect(await titles()).toHaveLength(0);
  });

  it('repairs a refused block into a draft and marks each item it changed', async () => {
    const owner = await seedOwner();
    const broken = {
      ...block,
      items: [
        ...block.items,
        { id: 't4', kind: 'task', description: 'Thank the testers.', dependsOn: ['t2', 't9'] },
        { id: 't5', kind: 'task', title: 'Close the survey', parent: 'p9', due: 'soon' },
      ],
    };
    const res = await paste(owner.importApp, answer(broken));
    expect(res.status).toBe(200);
    const result = (await res.json()) as { planId: string; items: number; toCheck: number };
    expect(result).toMatchObject({ items: 6, toCheck: 2 });

    const plan = (await (await owner.plans.request(`/${result.planId}`)).json()) as PlanDraftOut;
    const node = (ref: string) => plan.document.nodes.find((entry) => entry.ref === ref);
    expect(node('t4')?.fields.title).toBe('Thank the testers.');
    // The kept link to t2 is added after the checks are read, and must not settle t4's check.
    expect(node('t4')?.checks?.map((check) => check.field)).toEqual(['title', 'dependencies']);
    expect(plan.document.edges).toContainEqual({ fromRef: 't2', toRef: 't4', kind: 'blocks' });
    expect(node('t5')?.parentRef).toBe('chat-import-tasks');
    expect(node('t5')?.checks?.map((check) => check.field)).toEqual(['dueDate', 'placement']);
    expect(node('t1')).not.toHaveProperty('checks');

    const committed = await owner.plans.request(`/${result.planId}/commit`, {
      method: 'POST',
      headers: J,
      body: JSON.stringify({ refs: ['t4'] }),
    });
    expect(committed.status).toBe(200);
    const after = (await (await owner.plans.request(`/${result.planId}`)).json()) as PlanDraftOut;
    const created = after.document.nodes.find((entry) => entry.ref === 't4');
    expect(created?.status).toBe('confirmed');
    expect(created).not.toHaveProperty('checks');
  });

  it('lists each task after the tasks it depends on', async () => {
    const owner = await seedOwner();
    const reversed = {
      ...block,
      items: [
        { id: 't6', kind: 'task', title: 'Send the survey', dependsOn: ['t7'] },
        { id: 't7', kind: 'task', title: 'Write the survey' },
        { id: 't8', kind: 'task', title: 'Book the venue' },
      ],
    };
    const res = await paste(owner.importApp, answer(reversed));
    expect(res.status).toBe(200);
    const { planId } = (await res.json()) as { planId: string };
    const plan = (await (await owner.plans.request(`/${planId}`)).json()) as PlanDraftOut;
    const tasks = plan.document.nodes.filter((entry) => entry.kind === 'task');
    expect(tasks.map((entry) => entry.ref)).toEqual(['t7', 't6', 't8']);
  });

  it('writes nothing when the block is not JSON', async () => {
    const owner = await seedOwner();
    const res = await paste(owner.importApp, '```docket-import\n{ "items": [\n```');
    expect(res.status).toBe(422);
    const plans = await db
      .select()
      .from(schema.planDraft)
      .where(eq(schema.planDraft.ownerUserId, owner.userId));
    expect(plans).toHaveLength(0);
  });

  it('drafts one task from prose with no block', async () => {
    const owner = await seedOwner();
    const res = await paste(owner.importApp, 'Remember to renew the domain before it lapses.');
    expect(res.status).toBe(200);
    const result = (await res.json()) as { planId: string; source: string };
    expect(result.source).toBe('prose');
    const plan = (await (await owner.plans.request(`/${result.planId}`)).json()) as PlanDraftOut;
    expect(plan.document.nodes.filter((entry) => entry.kind === 'task')).toHaveLength(1);
    // A pasted conversation is only read to draft the task; it is not kept as the plan's notes.
    const root = plan.document.nodes.find((entry) => entry.ref === 'chat-import');
    expect(root?.fields.description).toBeUndefined();
  });

  it('reads only the start of a long pasted conversation', async () => {
    const owner = await seedOwner();
    const text = `${'a '.repeat(CHAT_IMPORT_PROSE_READ_LIMIT / 2)}Never read this.`;
    const res = await paste(owner.importApp, text);
    expect(res.status).toBe(200);
    const result = (await res.json()) as { planId: string };
    const plan = (await (await owner.plans.request(`/${result.planId}`)).json()) as PlanDraftOut;
    const task = plan.document.nodes.find((entry) => entry.kind === 'task');
    expect(JSON.stringify(task?.fields)).not.toContain('Never read this.');
  });
});
