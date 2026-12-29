/**
 * `@docket/api` — Extra branch coverage tests for Slack channel bindings validation,
 * fallbacks, team filters, `canvasId` updates, and `listBindableTargets`.
 */
import { eq } from 'drizzle-orm';
import { beforeAll, describe, expect, it, vi } from 'vitest';

import type * as DbModule from '@docket/db';

import { ApiError, NotFoundError, ValidationError } from '../../../src/error';
import type * as BindingsModule from '../../../src/services/slack/channel-bindings';
import { getDb, one, seedTaskAccessOrg } from '../../support/routes-harness';

vi.hoisted(() => {
  process.env['BETTER_AUTH_SECRET'] = 'test-secret-test-secret-test-secret-0123456789';
  process.env['CREDENTIALS_ENCRYPTION_KEY'] = Buffer.from('0'.repeat(32)).toString('base64');
});

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let bindings!: typeof BindingsModule;

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
  bindings = await import('../../../src/services/slack/channel-bindings');
});

interface SeededOrgFixture {
  readonly orgId: string;
  readonly teamId: string;
  readonly humanActorId: string;
  readonly integrationId: string;
  readonly slackTeamId: string;
  readonly projectId: string;
  readonly programId: string;
  readonly initiativeId: string;
}

async function seedBoundOrg(): Promise<SeededOrgFixture> {
  const base = await seedTaskAccessOrg(db, schema);
  const slackTeamId = `T-${base.orgId.slice(-6)}`;
  const intg = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: base.orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: 'connected',
        externalAccountId: 'U-BOT',
        createdBy: base.humanActorId,
        connection: {
          externalWorkspaceId: slackTeamId,
          account: 'Workspace Slack',
          appActorId: 'U-BOT',
        },
      })
      .returning({ id: schema.integration.id }),
  );
  const statuses = await db
    .select({
      id: schema.workStatus.id,
      entityType: schema.workStatus.entityType,
      key: schema.workStatus.key,
    })
    .from(schema.workStatus)
    .where(eq(schema.workStatus.organizationId, base.orgId));
  const statusFor = (entityType: string): { id: string; key: string } => {
    const match = statuses.find((s) => s.entityType === entityType);
    if (!match) throw new Error(`Missing workStatus for ${entityType}`);
    return { id: match.id, key: match.key };
  };
  const projStatus = statusFor('project');
  const progStatus = statusFor('program');
  const initStatus = statusFor('initiative');

  const proj = one(
    await db
      .insert(schema.project)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        name: 'Q1 Launch',
        statusId: projStatus.id,
        status: projStatus.key,
        visibility: 'public',
      })
      .returning({ id: schema.project.id }),
  );
  const prog = one(
    await db
      .insert(schema.program)
      .values({
        organizationId: base.orgId,
        teamId: base.teamId,
        name: 'Core Platform',
        statusId: progStatus.id,
        status: progStatus.key,
        visibility: 'public',
      })
      .returning({ id: schema.program.id }),
  );
  const init = one(
    await db
      .insert(schema.initiative)
      .values({
        organizationId: base.orgId,
        leadTeamId: base.teamId,
        name: 'Market Expansion',
        statusId: initStatus.id,
        status: initStatus.key,
      })
      .returning({ id: schema.initiative.id }),
  );

  return {
    orgId: base.orgId,
    teamId: base.teamId,
    humanActorId: base.humanActorId,
    integrationId: intg.id,
    slackTeamId,
    projectId: proj.id,
    programId: prog.id,
    initiativeId: init.id,
  };
}

describe('slack channel bindings extra branches', () => {
  it('validates channel names, missing org, missing targets, and missing integration or workspace ID', async () => {
    const org = await seedBoundOrg();
    expect(bindings.normalizeChannelName('  ###launch-room  ')).toBe('launch-room');

    await expect(
      bindings.listChannelBindings('non-existent-org-id', { database: db }),
    ).rejects.toBeInstanceOf(NotFoundError);

    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: org.orgId,
          teamId: org.slackTeamId,
          channelId: 'C_EMPTY_NAME',
          channelName: '  ###  ',
          targetKind: 'project',
          targetId: org.projectId,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(ValidationError);

    for (const kind of ['initiative', 'program', 'team'] as const) {
      await expect(
        bindings.upsertChannelBinding(
          {
            organizationId: org.orgId,
            teamId: org.slackTeamId,
            channelId: `C_MISS_${kind}`,
            channelName: `miss-${kind}`,
            targetKind: kind,
            targetId: `missing-${kind}-id`,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(NotFoundError);
    }

    const noIntgOrg = await seedTaskAccessOrg(db, schema);
    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: noIntgOrg.orgId,
          channelId: 'C_NO_INTG',
          channelName: 'no-intg',
          targetKind: 'team',
          targetId: noIntgOrg.teamId,
        },
        db,
      ),
    ).rejects.toSatisfy((err: unknown) => err instanceof ApiError && err.status === 409);

    const emptyMeta = await bindings.listChannelBindingsWithMeta(noIntgOrg.orgId, db);
    expect(emptyMeta.teamId).toBeNull();
    expect(
      await bindings.resolveBindingTeamId(noIntgOrg.orgId, undefined, 'C_NONE', db),
    ).toBeNull();

    const noTeamIdIntgOrg = await seedTaskAccessOrg(db, schema);
    await db.insert(schema.integration).values({
      organizationId: noTeamIdIntgOrg.orgId,
      provider: 'slack',
      pattern: 'connector',
      roles: ['signal'],
      status: 'connected',
      externalAccountId: 'U-BOT2',
      createdBy: noTeamIdIntgOrg.humanActorId,
      connection: { account: 'No Team Workspace', appActorId: 'U-BOT2' },
    });
    await expect(
      bindings.upsertChannelBinding(
        {
          organizationId: noTeamIdIntgOrg.orgId,
          channelId: 'C_NO_TEAM',
          channelName: 'no-team',
          targetKind: 'team',
          targetId: noTeamIdIntgOrg.teamId,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('supports canvasId updates, teamId resolution fallbacks, archived target display, and listBindableTargets', async () => {
    const org = await seedBoundOrg();
    const created = await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        channelId: 'C_FALLBACK',
        channelName: 'fallback',
        targetKind: 'project',
        targetId: org.projectId,
      },
      db,
    );
    await bindings.updateChannelBindingCanvasId(org.orgId, created.id, 'F_CANVAS_99', db);
    const updatedRow = await bindings.getChannelBindingForChannel(
      org.orgId,
      org.slackTeamId,
      'C_FALLBACK',
      db,
    );
    expect(updatedRow?.canvasId).toBe('F_CANVAS_99');

    expect(await bindings.resolveBindingTeamId(org.orgId, 'T_EXPLICIT', 'C_FALLBACK', db)).toBe(
      'T_EXPLICIT',
    );
    expect(await bindings.resolveBindingTeamId(org.orgId, undefined, 'C_FALLBACK', db)).toBe(
      org.slackTeamId,
    );
    expect(await bindings.resolveBindingTeamId(org.orgId, undefined, 'C_UNBOUND', db)).toBe(
      org.slackTeamId,
    );

    await bindings.upsertChannelBinding(
      {
        organizationId: org.orgId,
        teamId: 'T_OTHER',
        channelId: 'C_OTHER',
        channelName: 'other',
        targetKind: 'team',
        targetId: org.teamId,
      },
      db,
    );
    const filtered = await bindings.listChannelBindings(org.orgId, {
      teamId: 'T_OTHER',
      database: db,
    });
    expect(filtered.map((row) => row.channelId)).toEqual(['C_OTHER']);

    await db
      .update(schema.project)
      .set({ archivedAt: new Date() })
      .where(eq(schema.project.id, org.projectId));
    const listedAfterArchive = await bindings.listChannelBindings(org.orgId, { database: db });
    expect(listedAfterArchive.find((row) => row.channelId === 'C_FALLBACK')?.targetName).toBe(
      'Unavailable',
    );

    const targets = await bindings.listBindableTargets(org.orgId, db);
    expect(targets.some((entry) => entry.kind === 'project' && entry.id === org.projectId)).toBe(
      false,
    );
    expect(
      targets.some((entry) => entry.kind === 'initiative' && entry.id === org.initiativeId),
    ).toBe(true);
    expect(targets.some((entry) => entry.kind === 'program' && entry.id === org.programId)).toBe(
      true,
    );
    expect(targets.some((entry) => entry.kind === 'team' && entry.id === org.teamId)).toBe(true);

    await db
      .update(schema.integration)
      .set({ connection: { account: 'No Workspace ID', appActorId: 'U-BOT' } })
      .where(eq(schema.integration.id, org.integrationId));
    const metaFallback = await bindings.listChannelBindingsWithMeta(org.orgId, db);
    expect(metaFallback.teamId).toBeTruthy();
  });
});
