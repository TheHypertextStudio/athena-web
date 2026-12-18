import { resolve } from 'node:path';

import { PGlite } from '@electric-sql/pglite';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/pglite';
import { migrate } from 'drizzle-orm/pglite/migrator';
import { beforeAll, afterAll, describe, expect, it } from 'vitest';
import type { TurnMessage } from '@docket/athena/turn-protocol';

import {
  actor,
  agent,
  agentSession,
  agentSessionRun,
  agentSessionTranscript,
  approvalStatus,
  integration,
  integrationCredential,
  organization,
  sessionActivity,
  sessionKind,
  agentSessionRunStatus,
  user,
} from '../../src/schema';
import type { SessionActivityBody } from '../../src/types';
import { assertDefined } from '@docket/test-utils';

/**
 * Schema coverage for the Athena agent additions: the durable session transcript,
 * proposal groups on activities, the chat|job session kind, and org-held integration
 * credentials.
 */

const client = new PGlite('memory://');
const db = drizzle(client);

const ids: Record<string, string> = {};

beforeAll(async () => {
  await migrate(db, { migrationsFolder: resolve(import.meta.dirname, '../../drizzle') });

  ids['user'] = assertDefined(
    (
      await db
        .insert(user)
        .values({ name: 'Willie', email: 'w@example.com', emailVerified: true })
        .returning()
    )[0],
  ).id;
  ids['otherUser'] = assertDefined(
    (
      await db
        .insert(user)
        .values({ name: 'Alice', email: 'alice@example.com', emailVerified: true })
        .returning()
    )[0],
  ).id;
  ids['org'] = assertDefined(
    (await db.insert(organization).values({ name: 'Acme', slug: 'acme' }).returning())[0],
  ).id;
  ids['otherOrg'] = assertDefined(
    (await db.insert(organization).values({ name: 'Other', slug: 'other' }).returning())[0],
  ).id;
  ids['humanActor'] = assertDefined(
    (
      await db
        .insert(actor)
        .values({
          organizationId: ids['org'],
          kind: 'human',
          displayName: 'Willie',
          userId: ids['user'],
        })
        .returning()
    )[0],
  ).id;
  ids['agentActor'] = assertDefined(
    (
      await db
        .insert(actor)
        .values({ organizationId: ids['org'], kind: 'agent', displayName: 'Athena' })
        .returning()
    )[0],
  ).id;
  ids['agent'] = assertDefined(
    (
      await db
        .insert(agent)
        .values({ organizationId: ids['org'], actorId: ids['agentActor'] })
        .returning()
    )[0],
  ).id;
});

afterAll(async () => {
  await client.close();
});

describe('athena schema additions', () => {
  it('creates the agent_session_transcript and integration_credential tables', async () => {
    for (const table of ['agent_session_transcript', 'integration_credential']) {
      const res = (await db.execute(
        sql`select to_regclass(${`public.${table}`}) as reg`,
      )) as unknown as { rows: { reg: string | null }[] };
      expect(res.rows[0]?.reg, `table ${table} should exist`).not.toBeNull();
    }
  });

  it('defaults agent_session.kind to job and accepts chat', async () => {
    expect(sessionKind.enumValues).toEqual(['chat', 'job']);
    const job = assertDefined(
      (
        await db
          .insert(agentSession)
          .values({
            organizationId: assertDefined(ids['org']),
            agentId: assertDefined(ids['agent']),
            trigger: 'delegation',
          })
          .returning()
      )[0],
    );
    expect(job.kind).toBe('job');
    expect(job.executorKind).toBe('registered_agent');
    expect(job.ownerUserId).toBeNull();

    const chat = assertDefined(
      (
        await db
          .insert(agentSession)
          .values({
            organizationId: assertDefined(ids['org']),
            agentId: assertDefined(ids['agent']),
            trigger: 'delegation',
            kind: 'chat',
          })
          .returning()
      )[0],
    );
    expect(chat.kind).toBe('chat');
    ids['session'] = job.id;
  });

  it('enforces the executor ownership shape at the database boundary', async () => {
    const athena = assertDefined(
      (
        await db
          .insert(agentSession)
          .values({
            executorKind: 'athena',
            organizationId: null,
            contextOrganizationId: assertDefined(ids['org']),
            agentId: null,
            ownerUserId: assertDefined(ids['user']),
            trigger: 'delegation',
            initiatorId: assertDefined(ids['humanActor']),
          })
          .returning()
      )[0],
    );
    expect(athena.ownerUserId).toBe(ids['user']);
    expect(athena.contextOrganizationId).toBe(ids['org']);
    ids['athenaSession'] = athena.id;

    const contextFreeAthena = assertDefined(
      (
        await db
          .insert(agentSession)
          .values({
            executorKind: 'athena',
            organizationId: null,
            agentId: null,
            ownerUserId: assertDefined(ids['user']),
            trigger: 'delegation',
          })
          .returning()
      )[0],
    );
    ids['contextFreeAthenaSession'] = contextFreeAthena.id;
    expect(contextFreeAthena.contextOrganizationId).toBeNull();

    await expect(
      db.insert(agentSession).values({
        executorKind: 'athena',
        organizationId: null,
        agentId: null,
        ownerUserId: null,
        trigger: 'delegation',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(agentSession).values({
        executorKind: 'athena',
        organizationId: assertDefined(ids['org']),
        contextOrganizationId: assertDefined(ids['org']),
        agentId: null,
        ownerUserId: assertDefined(ids['user']),
        trigger: 'delegation',
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(agentSession).values({
        executorKind: 'registered_agent',
        organizationId: assertDefined(ids['org']),
        agentId: assertDefined(ids['agent']),
        ownerUserId: assertDefined(ids['user']),
        trigger: 'delegation',
      }),
    ).rejects.toThrow();
  });

  it('persists one idempotent durable run generation for a session', async () => {
    expect(agentSessionRunStatus.enumValues).toEqual([
      'queued',
      'running',
      'waiting',
      'completed',
      'failed',
      'canceled',
    ]);
    const run = assertDefined(
      (
        await db
          .insert(agentSessionRun)
          .values({
            sessionId: assertDefined(ids['session']),
            organizationId: assertDefined(ids['org']),
            generation: 1,
            workflowInstanceId: `${assertDefined(ids['session'])}:1`,
          })
          .returning()
      )[0],
    );
    expect(run.status).toBe('queued');
    expect(run.attempt).toBe(0);

    await expect(
      db.insert(agentSessionRun).values({
        sessionId: assertDefined(ids['session']),
        organizationId: assertDefined(ids['org']),
        generation: 1,
        workflowInstanceId: `${assertDefined(ids['session'])}:retry`,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(agentSessionRun).values({
        sessionId: assertDefined(ids['session']),
        organizationId: assertDefined(ids['org']),
        generation: 2,
        workflowInstanceId: `${assertDefined(ids['session'])}:not-the-generation`,
      }),
    ).rejects.toThrow();
  });

  it('persists a fenced lease token and the non-repeatable action execution state', async () => {
    expect(approvalStatus.enumValues).toEqual([
      'proposed',
      'approved',
      'executing',
      'rejected',
      'applied',
      'failed',
      'superseded',
      'expired',
    ]);

    const [run] = await db
      .insert(agentSessionRun)
      .values({
        sessionId: assertDefined(ids['contextFreeAthenaSession']),
        organizationId: null,
        ownerUserId: assertDefined(ids['user']),
        generation: 7,
        workflowInstanceId: `${assertDefined(ids['contextFreeAthenaSession'])}:7`,
        status: 'running',
        leaseToken: 'worker-token',
        leaseExpiresAt: new Date(Date.now() + 60_000),
      })
      .returning();

    expect(run?.leaseToken).toBe('worker-token');
  });

  it('attributes Athena runs and transcripts to their owning user', async () => {
    const run = assertDefined(
      (
        await db
          .insert(agentSessionRun)
          .values({
            sessionId: assertDefined(ids['athenaSession']),
            organizationId: null,
            ownerUserId: assertDefined(ids['user']),
            generation: 1,
            workflowInstanceId: `${assertDefined(ids['athenaSession'])}:1`,
          })
          .returning()
      )[0],
    );
    expect(run.ownerUserId).toBe(ids['user']);

    const transcript = assertDefined(
      (
        await db
          .insert(agentSessionTranscript)
          .values({
            sessionId: assertDefined(ids['athenaSession']),
            organizationId: null,
            ownerUserId: assertDefined(ids['user']),
            messages: [],
          })
          .returning()
      )[0],
    );
    expect(transcript.ownerUserId).toBe(ids['user']);

    await expect(
      db.insert(agentSessionRun).values({
        sessionId: assertDefined(ids['athenaSession']),
        organizationId: assertDefined(ids['org']),
        ownerUserId: assertDefined(ids['user']),
        generation: 2,
        workflowInstanceId: `${assertDefined(ids['athenaSession'])}:2`,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(agentSessionTranscript).values({
        sessionId: assertDefined(ids['contextFreeAthenaSession']),
        organizationId: assertDefined(ids['org']),
        ownerUserId: assertDefined(ids['user']),
        messages: [],
      }),
    ).rejects.toThrow();
  });

  it('requires run and transcript attribution to match their parent session', async () => {
    await expect(
      db.insert(agentSessionRun).values({
        sessionId: assertDefined(ids['contextFreeAthenaSession']),
        organizationId: null,
        ownerUserId: assertDefined(ids['otherUser']),
        generation: 1,
        workflowInstanceId: `${assertDefined(ids['contextFreeAthenaSession'])}:wrong-owner`,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(agentSessionTranscript).values({
        sessionId: assertDefined(ids['contextFreeAthenaSession']),
        organizationId: null,
        ownerUserId: assertDefined(ids['otherUser']),
        messages: [],
      }),
    ).rejects.toThrow();

    const registeredSession = assertDefined(
      (
        await db
          .insert(agentSession)
          .values({
            organizationId: assertDefined(ids['org']),
            agentId: assertDefined(ids['agent']),
            trigger: 'delegation',
          })
          .returning()
      )[0],
    );
    await expect(
      db.insert(agentSessionRun).values({
        sessionId: registeredSession.id,
        organizationId: assertDefined(ids['otherOrg']),
        generation: 1,
        workflowInstanceId: `${registeredSession.id}:wrong-org`,
      }),
    ).rejects.toThrow();
    await expect(
      db.insert(agentSessionTranscript).values({
        sessionId: registeredSession.id,
        organizationId: assertDefined(ids['otherOrg']),
        messages: [],
      }),
    ).rejects.toThrow();
  });

  it('round-trips a durable transcript of TurnMessages keyed by session', async () => {
    const messages: TurnMessage[] = [
      { role: 'user', content: [{ type: 'text', text: 'Import my Sunsama backlog.' }] },
      {
        role: 'assistant',
        content: [
          { type: 'thinking', thinking: 'Reading the source.', signature: 'sig-1' },
          { type: 'tool_use', id: 'toolu_1', name: 'sunsama__get_backlog_tasks', input: {} },
        ],
      },
    ];
    await db.insert(agentSessionTranscript).values({
      sessionId: assertDefined(ids['session']),
      organizationId: assertDefined(ids['org']),
      messages,
    });
    const row = assertDefined(
      (
        await db
          .select()
          .from(agentSessionTranscript)
          .where(eq(agentSessionTranscript.sessionId, assertDefined(ids['session'])))
      )[0],
    );
    expect(row.messages).toEqual(messages);
    expect(row.updatedAt).toBeInstanceOf(Date);
  });

  it('stores proposal groups and the executable toolCall on action activities', async () => {
    const body: SessionActivityBody = {
      action: {
        kind: 'create_task',
        summary: 'Create task "Book the venue"',
        toolCall: {
          connection: 'docket',
          tool: 'create_task',
          input: { title: 'Book the venue' },
          toolUseId: 'toolu_2',
        },
        mode: 'proposal',
      },
    };
    const row = assertDefined(
      (
        await db
          .insert(sessionActivity)
          .values({
            sessionId: assertDefined(ids['session']),
            organizationId: assertDefined(ids['org']),
            type: 'action',
            body,
            approvalStatus: 'proposed',
            proposalGroupId: '01HZPROPOSALGROUP000000001',
          })
          .returning()
      )[0],
    );
    expect(row.proposalGroupId).toBe('01HZPROPOSALGROUP000000001');
    expect(row.body.action?.toolCall?.tool).toBe('create_task');

    const grouped = await db
      .select()
      .from(sessionActivity)
      .where(eq(sessionActivity.proposalGroupId, '01HZPROPOSALGROUP000000001'));
    expect(grouped).toHaveLength(1);
  });

  it('allows personal activity without workspace attribution', async () => {
    const row = assertDefined(
      (
        await db
          .insert(sessionActivity)
          .values({
            sessionId: assertDefined(ids['athenaSession']),
            organizationId: null,
            type: 'response',
            body: { text: 'What should I work on today?' },
          })
          .returning()
      )[0],
    );
    expect(row.organizationId).toBeNull();
  });

  it('stores an org-held integration credential 1:1 with its integration', async () => {
    ids['integration'] = assertDefined(
      (
        await db
          .insert(integration)
          .values({
            organizationId: assertDefined(ids['org']),
            provider: 'mcp',
            pattern: 'connector',
            config: { url: 'https://mcp.sunsama.com', label: 'Sunsama', alias: 'sunsama' },
          })
          .returning()
      )[0],
    ).id;
    const cred = assertDefined(
      (
        await db
          .insert(integrationCredential)
          .values({
            organizationId: assertDefined(ids['org']),
            integrationId: ids['integration'],
            ciphertext: 'v1:gcm:deadbeef',
          })
          .returning()
      )[0],
    );
    expect(cred.ciphertext).toBe('v1:gcm:deadbeef');

    // 1:1 — a second credential row for the same integration is rejected.
    await expect(
      db.insert(integrationCredential).values({
        organizationId: assertDefined(ids['org']),
        integrationId: ids['integration'],
        ciphertext: 'v1:gcm:other',
      }),
    ).rejects.toThrow();
  });

  it('cascades transcript and credential deletes from their parents', async () => {
    await db.delete(agentSession).where(eq(agentSession.id, assertDefined(ids['session'])));
    const transcripts = await db
      .select()
      .from(agentSessionTranscript)
      .where(eq(agentSessionTranscript.sessionId, assertDefined(ids['session'])));
    expect(transcripts).toHaveLength(0);

    await db.delete(integration).where(eq(integration.id, assertDefined(ids['integration'])));
    const creds = await db
      .select()
      .from(integrationCredential)
      .where(eq(integrationCredential.integrationId, assertDefined(ids['integration'])));
    expect(creds).toHaveLength(0);
  });
});
