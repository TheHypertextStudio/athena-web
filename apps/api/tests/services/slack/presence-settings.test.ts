/**
 * `@docket/api` — DB-backed tests for Slack org/personal settings and presence persistence.
 */
import { eq } from 'drizzle-orm';
import { afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import type * as DbModule from '@docket/db';
import { MockSlackClient, RealSlackClient } from '@docket/integrations';

import { env } from '../../../src/env';
import { sealCredential } from '../../../src/lib/credentials';
import { SLACK_DISCONNECTED_COPY } from '../../../src/lib/slack-app';
import {
  createDrizzleSlackPresenceStore,
  findPersonalSlackContext,
  loadSlackOrgSettingsView,
  loadSlackPersonalSettingsView,
  resolveSlackUserClient,
  SlackPresenceSyncError,
  updateSlackOrgSettings,
  updateSlackPersonalSettings,
  type SlackPresenceStateRecord,
} from '../../../src/services/slack/presence-settings';
import { getDb, one, seedBaseOrg, seedUserWithHub } from '../../support/routes-harness';

interface SeededSlackContext {
  readonly orgId: string;
  readonly userId: string;
  readonly actorId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
}

interface SeedOptions {
  readonly status?: 'connected' | 'error' | 'pending';
  readonly config?: Record<string, unknown>;
  readonly workspaceName?: string;
  readonly teamId?: string;
  readonly slackUserId?: string;
  readonly accountId?: string;
  readonly accessToken?: string | null;
  readonly skipAccount?: boolean;
  readonly skipPresence?: boolean;
  readonly activeSource?: string | null;
  readonly activeStatusText?: string | null;
  readonly activeStatusEmoji?: string | null;
  readonly statusExpiration?: number | null;
  readonly dndActive?: boolean;
  readonly privacyLevel?: 'generic' | 'project' | 'task';
  readonly orgCeiling?: 'generic' | 'project' | 'task';
  readonly allowPersonalTitles?: boolean;
}

const mutableEnv = env as { CREDENTIALS_ENCRYPTION_KEY?: string | undefined };

let schema!: typeof DbModule;
let db!: typeof DbModule.db;
let originalKey: string | undefined;
let seedCounter = 0;

function nextTeamId(prefix: string): string {
  seedCounter += 1;
  return `${prefix}${seedCounter}`;
}

interface PresenceInsertInput {
  readonly orgId: string;
  readonly userId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly options: SeedOptions;
}

async function insertSlackIntegration(
  orgId: string,
  humanActorId: string,
  teamId: string,
  slackUserId: string,
  options: SeedOptions,
): Promise<string> {
  const connection = options.workspaceName
    ? { externalWorkspaceId: teamId, account: options.workspaceName }
    : { externalWorkspaceId: teamId };
  const row = one(
    await db
      .insert(schema.integration)
      .values({
        organizationId: orgId,
        provider: 'slack',
        pattern: 'connector',
        roles: ['signal'],
        status: options.status ?? 'connected',
        externalAccountId: slackUserId,
        connection,
        config: options.config ?? {},
        createdBy: humanActorId,
      })
      .returning({ id: schema.integration.id }),
  );
  return row.id;
}

async function insertSlackAccount(
  userId: string,
  slackUserId: string,
  options: SeedOptions,
): Promise<void> {
  if (options.skipAccount) return;
  await db.insert(schema.account).values({
    userId,
    providerId: 'slack',
    accountId: options.accountId ?? slackUserId,
    accessToken: options.accessToken === undefined ? sealCredential('mock') : options.accessToken,
  });
}

async function insertPresenceState(input: PresenceInsertInput): Promise<void> {
  const { options } = input;
  if (options.skipPresence) return;
  await db.insert(schema.slackPresenceState).values({
    organizationId: input.orgId,
    userId: input.userId,
    integrationId: input.integrationId,
    teamId: input.teamId,
    slackUserId: input.slackUserId,
    privacyLevel: options.privacyLevel ?? 'project',
    orgCeiling: options.orgCeiling ?? 'task',
    allowPersonalTitles: options.allowPersonalTitles ?? false,
    activeSource: options.activeSource ?? null,
    activeStatusText: options.activeStatusText ?? null,
    activeStatusEmoji: options.activeStatusEmoji ?? null,
    statusExpiration: options.statusExpiration ?? null,
    dndActive: options.dndActive ?? false,
  });
}

async function seedSlackContext(options: SeedOptions = {}): Promise<SeededSlackContext> {
  const { orgId, humanActorId } = await seedBaseOrg(db, schema);
  const teamId = options.teamId ?? nextTeamId('T_PS_');
  const slackUserId = options.slackUserId ?? `U_${teamId}`;
  const userId = await seedUserWithHub(db, schema, `ps-${teamId}`);
  await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, humanActorId));
  const integrationId = await insertSlackIntegration(
    orgId,
    humanActorId,
    teamId,
    slackUserId,
    options,
  );
  await insertSlackAccount(userId, slackUserId, options);
  await insertPresenceState({ orgId, userId, integrationId, teamId, slackUserId, options });
  return { orgId, userId, actorId: humanActorId, integrationId, teamId, slackUserId };
}

beforeAll(async () => {
  schema = await getDb();
  db = schema.db;
});

beforeEach(() => {
  originalKey = mutableEnv.CREDENTIALS_ENCRYPTION_KEY;
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = Buffer.alloc(32, 7).toString('base64');
});

afterEach(() => {
  mutableEnv.CREDENTIALS_ENCRYPTION_KEY = originalKey;
});

describe('createDrizzleSlackPresenceStore', () => {
  it('returns null when missing, inserts new rows, and updates on conflict', async () => {
    const ctx = await seedSlackContext({ skipPresence: true });
    const store = createDrizzleSlackPresenceStore(db);

    expect(await store.get(ctx.userId, ctx.teamId)).toBeNull();

    const initial: SlackPresenceStateRecord = {
      organizationId: ctx.orgId,
      userId: ctx.userId,
      integrationId: ctx.integrationId,
      teamId: ctx.teamId,
      slackUserId: ctx.slackUserId,
      privacyLevel: 'project',
      orgCeiling: 'task',
      allowPersonalTitles: false,
      activeSource: 'focus',
      activeStatusText: 'Focusing · Alpha',
      activeStatusEmoji: ':dart:',
      statusExpiration: Math.floor(Date.now() / 1000) + 1800,
      dndActive: true,
    };
    await store.upsert(initial);
    expect(await store.get(ctx.userId, ctx.teamId)).toEqual(initial);

    const updated: SlackPresenceStateRecord = {
      ...initial,
      privacyLevel: 'generic',
      orgCeiling: 'project',
      allowPersonalTitles: true,
      activeSource: null,
      activeStatusText: null,
      activeStatusEmoji: null,
      statusExpiration: null,
      dndActive: false,
    };
    await store.upsert(updated);
    expect(await store.get(ctx.userId, ctx.teamId)).toEqual(updated);
  });
});

describe('resolveSlackUserClient', () => {
  it('returns null when absent or tokenless, MockSlackClient for mock, RealSlackClient otherwise', async () => {
    const absent = await seedSlackContext({ skipAccount: true });
    expect(await resolveSlackUserClient(absent.userId, absent.slackUserId, db)).toBeNull();

    const tokenless = await seedSlackContext({ accessToken: null });
    expect(await resolveSlackUserClient(tokenless.userId, tokenless.slackUserId, db)).toBeNull();

    const mockCtx = await seedSlackContext({ accessToken: sealCredential('mock') });
    expect(await resolveSlackUserClient(mockCtx.userId, mockCtx.slackUserId, db)).toBeInstanceOf(
      MockSlackClient,
    );

    const realCtx = await seedSlackContext({ accessToken: sealCredential('xoxp-real-token') });
    expect(await resolveSlackUserClient(realCtx.userId, realCtx.slackUserId, db)).toBeInstanceOf(
      RealSlackClient,
    );
  });
});

describe('loadSlackOrgSettingsView & updateSlackOrgSettings', () => {
  it('returns disconnected defaults when no Slack integration exists', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const view = await loadSlackOrgSettingsView(orgId, db);
    expect(view).toEqual({
      organizationId: orgId,
      status: 'disconnected',
      workspaceName: null,
      teamId: null,
      disconnectedMessage: null,
      settings: {
        privacyCeiling: 'task',
        defaultCaptureEmoji: 'pushpin',
        publicUnfurlEnabled: true,
        canvasRefreshEnabled: true,
      },
      channelBindingsCount: 0,
    });
  });

  it('surfaces error status copy and falls back on malformed org config', async () => {
    const ctx = await seedSlackContext({
      status: 'error',
      workspaceName: 'Hypertext',
      config: { slackOrgSettings: { privacyCeiling: 'bogus_level' } },
    });
    const view = await loadSlackOrgSettingsView(ctx.orgId, db);
    expect(view.status).toBe('error');
    expect(view.workspaceName).toBe('Hypertext');
    expect(view.teamId).toBe(ctx.teamId);
    expect(view.disconnectedMessage).toBe(SLACK_DISCONNECTED_COPY);
    expect(view.settings.privacyCeiling).toBe('task');
  });

  it('treats pending org integrations as disconnected', async () => {
    const ctx = await seedSlackContext({ status: 'pending' });
    const view = await loadSlackOrgSettingsView(ctx.orgId, db);
    expect(view.status).toBe('disconnected');
    expect(view.disconnectedMessage).toBeNull();
  });

  it('throws slack_disconnected when updating settings for an unconnected org', async () => {
    const { orgId } = await seedBaseOrg(db, schema);
    const error: unknown = await updateSlackOrgSettings(
      orgId,
      { privacyCeiling: 'project' },
      db,
    ).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(SlackPresenceSyncError);
    expect(error).toMatchObject({ code: 'slack_disconnected' });
  });

  it('updates all org settings, normalizes emoji, and propagates privacyCeiling', async () => {
    const ctx = await seedSlackContext({
      status: 'connected',
      workspaceName: 'Acme',
      orgCeiling: 'task',
    });

    const updated = await updateSlackOrgSettings(
      ctx.orgId,
      {
        privacyCeiling: 'project',
        defaultCaptureEmoji: ':docket_pin:',
        publicUnfurlEnabled: false,
        canvasRefreshEnabled: false,
      },
      db,
    );
    expect(updated.settings).toEqual({
      privacyCeiling: 'project',
      defaultCaptureEmoji: 'docket_pin',
      publicUnfurlEnabled: false,
      canvasRefreshEnabled: false,
    });

    const [presenceRow] = await db
      .select({ orgCeiling: schema.slackPresenceState.orgCeiling })
      .from(schema.slackPresenceState)
      .where(eq(schema.slackPresenceState.organizationId, ctx.orgId))
      .limit(1);
    expect(presenceRow?.orgCeiling).toBe('project');

    const preserved = await updateSlackOrgSettings(ctx.orgId, {}, db);
    expect(preserved.settings).toEqual(updated.settings);
  });
});

describe('loadSlackPersonalSettingsView & updateSlackPersonalSettings', () => {
  it('returns disconnected defaults when caller has no presence or account', async () => {
    const { orgId, humanActorId } = await seedBaseOrg(db, schema);
    const userId = await seedUserWithHub(db, schema, 'ps-empty');
    await db.update(schema.actor).set({ userId }).where(eq(schema.actor.id, humanActorId));
    expect(orgId).toBeTruthy();

    const ctx = await findPersonalSlackContext(userId, db);
    expect(ctx.presence).toBeUndefined();
    expect(ctx.orgIntegration).toBeUndefined();

    const view = await loadSlackPersonalSettingsView(userId, db);
    expect(view).toMatchObject({
      status: 'disconnected',
      hasPersonalLink: false,
      workspaceName: null,
      teamId: null,
      organizationId: null,
      orgCeiling: 'task',
      effectiveOrgPrivacyLevel: 'task',
      disconnectedMessage: null,
    });
  });

  it('derives connected status for personal link on pending org and handles bot accounts', async () => {
    const linked = await seedSlackContext({
      status: 'pending',
      workspaceName: 'PendingOrg',
      allowPersonalTitles: true,
      privacyLevel: 'generic',
    });
    const linkedView = await loadSlackPersonalSettingsView(linked.userId, db);
    expect(linkedView.status).toBe('connected');
    expect(linkedView.hasPersonalLink).toBe(true);
    expect(linkedView.settings.allowPersonalTitles).toBe(true);
    expect(linkedView.effectiveOrgPrivacyLevel).toBe('generic');

    const botOnly = await seedSlackContext({
      status: 'error',
      accountId: 'bot:T_BOT',
      config: { slackUserPreferences: ['not-a-map'] },
    });
    const botView = await loadSlackPersonalSettingsView(botOnly.userId, db);
    expect(botView.status).toBe('error');
    expect(botView.hasPersonalLink).toBe(false);
    expect(botView.disconnectedMessage).toBe(SLACK_DISCONNECTED_COPY);
  });

  it('reads valid user preferences with personalCaptureEmoji and falls back on invalid entry', async () => {
    const ctx = await seedSlackContext({
      status: 'connected',
      config: {
        slackOrgSettings: { privacyCeiling: 'project', defaultCaptureEmoji: ':star:' },
        slackUserPreferences: {},
      },
    });
    await db
      .update(schema.integration)
      .set({
        config: {
          slackOrgSettings: { privacyCeiling: 'project', defaultCaptureEmoji: ':star:' },
          slackUserPreferences: {
            [ctx.userId]: {
              focusStatusEnabled: false,
              dndEnabled: false,
              privacyLevel: 'task',
              allowPersonalTitles: true,
              workScheduleSyncEnabled: false,
              personalCaptureEmoji: ':fire:',
              paused: true,
            },
          },
        },
      })
      .where(eq(schema.integration.id, ctx.integrationId));

    const view = await loadSlackPersonalSettingsView(ctx.userId, db);
    expect(view.orgCeiling).toBe('project');
    expect(view.effectiveOrgPrivacyLevel).toBe('project');
    expect(view.defaultCaptureEmoji).toBe('star');
    expect(view.settings).toEqual({
      focusStatusEnabled: false,
      dndEnabled: false,
      privacyLevel: 'task',
      allowPersonalTitles: true,
      workScheduleSyncEnabled: false,
      personalCaptureEmoji: 'fire',
      paused: true,
    });

    await db
      .update(schema.integration)
      .set({
        config: {
          slackUserPreferences: {
            [ctx.userId]: { privacyLevel: 'invalid' },
          },
        },
      })
      .where(eq(schema.integration.id, ctx.integrationId));
    const fallbackView = await loadSlackPersonalSettingsView(ctx.userId, db);
    expect(fallbackView.settings.focusStatusEnabled).toBe(true);
    expect(fallbackView.settings.personalCaptureEmoji).toBeNull();
  });

  it('throws slack_disconnected when caller has no linked org integration', async () => {
    const userId = await seedUserWithHub(db, schema, 'ps-no-org');
    const error: unknown = await updateSlackPersonalSettings(userId, { paused: true }, db).catch(
      (caught: unknown) => caught,
    );
    expect(error).toBeInstanceOf(SlackPresenceSyncError);
    expect(error).toMatchObject({ code: 'slack_disconnected' });
  });

  it('clamps patched privacyLevel, handles null resets, and preserves omitted fields', async () => {
    const ctx = await seedSlackContext({
      status: 'connected',
      config: { slackOrgSettings: { privacyCeiling: 'project' }, slackUserPreferences: 'invalid' },
    });

    const first = await updateSlackPersonalSettings(
      ctx.userId,
      {
        focusStatusEnabled: false,
        dndEnabled: false,
        privacyLevel: 'task',
        allowPersonalTitles: true,
        workScheduleSyncEnabled: false,
        personalCaptureEmoji: ':rocket:',
        paused: true,
      },
      db,
    );
    expect(first.settings).toEqual({
      focusStatusEnabled: false,
      dndEnabled: false,
      privacyLevel: 'project',
      allowPersonalTitles: true,
      workScheduleSyncEnabled: false,
      personalCaptureEmoji: 'rocket',
      paused: true,
    });

    const unchanged = await updateSlackPersonalSettings(ctx.userId, {}, db);
    expect(unchanged.settings).toEqual(first.settings);

    const cleared = await updateSlackPersonalSettings(
      ctx.userId,
      { privacyLevel: null, personalCaptureEmoji: null },
      db,
    );
    // buildPersonalSettingsView falls back to presence.privacyLevel, which resets to orgCeiling.
    expect(cleared.settings.privacyLevel).toBe('project');
    expect(cleared.settings.personalCaptureEmoji).toBeNull();

    const [intgRow] = await db
      .select({ config: schema.integration.config })
      .from(schema.integration)
      .where(eq(schema.integration.id, ctx.integrationId))
      .limit(1);
    const prefs = (intgRow?.config['slackUserPreferences'] ?? {}) as Record<
      string,
      Record<string, unknown>
    >;
    expect(prefs[ctx.userId]?.['privacyLevel']).toBeNull();

    const [row] = await db
      .select({ privacyLevel: schema.slackPresenceState.privacyLevel })
      .from(schema.slackPresenceState)
      .where(
        eq(
          schema.slackPresenceState.id,
          (await findPersonalSlackContext(ctx.userId, db)).presence?.id ?? '',
        ),
      )
      .limit(1);
    expect(row?.privacyLevel).toBe('project');
  });
});
