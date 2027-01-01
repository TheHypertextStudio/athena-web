/**
 * `@docket/api` — persistence helpers for Slack org/personal settings and presence state.
 */
import { account, db, integration, slackPresenceState, type Database } from '@docket/db';
import { MockSlackClient, RealSlackClient, type SlackClient } from '@docket/integrations';
import { and, desc, eq } from 'drizzle-orm';

import { unsealCredential } from '../../lib/credentials';
import { SLACK_DISCONNECTED_COPY } from '../../lib/slack-app';
import {
  clampPrivacyLevel,
  DEFAULT_CAPTURE_EMOJI,
  normalizeCaptureEmoji,
  SlackPresenceSyncError,
  type SlackPrivacyLevel,
} from './presence-core';
import {
  SlackOrgSettingsSchema,
  SlackPersonalSettingsSchema,
  type SlackConnectionStatus,
  type SlackOrgSettings,
  type SlackOrgSettingsPatch,
  type SlackOrgSettingsView,
  type SlackPersonalSettings,
  type SlackPersonalSettingsPatch,
  type SlackPersonalSettingsView,
  type SlackPresenceSnapshot,
} from './presence-schemas';

export * from './presence-core';
export * from './presence-schemas';

const DEFAULT_ORG_SETTINGS: SlackOrgSettings = {
  privacyCeiling: 'task',
  defaultCaptureEmoji: DEFAULT_CAPTURE_EMOJI,
  publicUnfurlEnabled: true,
  canvasRefreshEnabled: true,
};

const DEFAULT_PERSONAL_SETTINGS: SlackPersonalSettings = {
  focusStatusEnabled: true,
  dndEnabled: true,
  privacyLevel: null,
  allowPersonalTitles: false,
  workScheduleSyncEnabled: true,
  personalCaptureEmoji: null,
  paused: false,
};

/** Stored representation of a user's `slack_presence_state` row. */
export interface SlackPresenceStateRecord {
  readonly organizationId: string;
  readonly userId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly privacyLevel: SlackPrivacyLevel;
  readonly orgCeiling: SlackPrivacyLevel;
  readonly allowPersonalTitles: boolean;
  readonly activeSource: string | null;
  readonly activeStatusText: string | null;
  readonly activeStatusEmoji: string | null;
  readonly statusExpiration: number | null;
  readonly dndActive: boolean;
}

/** Narrow persistence port for reading and upserting `slack_presence_state`. */
export interface SlackPresenceStore {
  get(userId: string, teamId: string): Promise<SlackPresenceStateRecord | null>;
  upsert(record: SlackPresenceStateRecord): Promise<void>;
}

/** Create a Drizzle-backed {@link SlackPresenceStore} bound to `database`. */
export function createDrizzleSlackPresenceStore(database: Database = db): SlackPresenceStore {
  return {
    async get(userId: string, teamId: string): Promise<SlackPresenceStateRecord | null> {
      const [row] = await database
        .select()
        .from(slackPresenceState)
        .where(and(eq(slackPresenceState.userId, userId), eq(slackPresenceState.teamId, teamId)))
        .limit(1);
      if (!row) return null;
      return {
        organizationId: row.organizationId,
        userId: row.userId,
        integrationId: row.integrationId,
        teamId: row.teamId,
        slackUserId: row.slackUserId,
        privacyLevel: row.privacyLevel,
        orgCeiling: row.orgCeiling,
        allowPersonalTitles: row.allowPersonalTitles,
        activeSource: row.activeSource,
        activeStatusText: row.activeStatusText,
        activeStatusEmoji: row.activeStatusEmoji,
        statusExpiration: row.statusExpiration,
        dndActive: row.dndActive,
      };
    },

    async upsert(record: SlackPresenceStateRecord): Promise<void> {
      const fields = {
        organizationId: record.organizationId,
        integrationId: record.integrationId,
        slackUserId: record.slackUserId,
        privacyLevel: record.privacyLevel,
        orgCeiling: record.orgCeiling,
        allowPersonalTitles: record.allowPersonalTitles,
        activeSource: record.activeSource,
        activeStatusText: record.activeStatusText,
        activeStatusEmoji: record.activeStatusEmoji,
        statusExpiration: record.statusExpiration,
        dndActive: record.dndActive,
      };
      await database
        .insert(slackPresenceState)
        .values({ userId: record.userId, teamId: record.teamId, ...fields })
        .onConflictDoUpdate({
          target: [slackPresenceState.userId, slackPresenceState.teamId],
          set: fields,
        });
    },
  };
}

/** Read the workspace's Slack settings from its integration config, with defaults. */
export function readOrgSettings(config: Record<string, unknown> | undefined): SlackOrgSettings {
  if (!config) return { ...DEFAULT_ORG_SETTINGS };
  const parsed = SlackOrgSettingsSchema.safeParse(config['slackOrgSettings']);
  if (!parsed.success) return { ...DEFAULT_ORG_SETTINGS };
  return {
    ...parsed.data,
    defaultCaptureEmoji: normalizeCaptureEmoji(parsed.data.defaultCaptureEmoji),
  };
}

/** Read one person's Slack preferences from an integration config, with defaults. */
export function readUserPreferences(
  config: Record<string, unknown> | undefined,
  userId: string,
): SlackPersonalSettings {
  const all = config?.['slackUserPreferences'];
  if (!all || typeof all !== 'object' || Array.isArray(all)) {
    return { ...DEFAULT_PERSONAL_SETTINGS };
  }
  const parsed = SlackPersonalSettingsSchema.safeParse((all as Record<string, unknown>)[userId]);
  if (!parsed.success) return { ...DEFAULT_PERSONAL_SETTINGS };
  return {
    ...parsed.data,
    personalCaptureEmoji: parsed.data.personalCaptureEmoji
      ? normalizeCaptureEmoji(parsed.data.personalCaptureEmoji)
      : null,
  };
}

function toConnectionStatus(
  row: typeof integration.$inferSelect | undefined,
): SlackConnectionStatus {
  if (row?.status === 'connected') return 'connected';
  if (row?.status === 'error') return 'error';
  return 'disconnected';
}

function hasUsablePersonalToken(slackAccount: typeof account.$inferSelect | undefined): boolean {
  return Boolean(slackAccount?.accessToken && !slackAccount.accountId.startsWith('bot:'));
}

function extractUserPreferencesMap(config: Record<string, unknown>): Record<string, unknown> {
  const raw = config['slackUserPreferences'];
  return raw && typeof raw === 'object' && !Array.isArray(raw)
    ? (raw as Record<string, unknown>)
    : {};
}

function resolvePatchedPrivacyLevel(
  current: SlackPrivacyLevel | null,
  patch: SlackPrivacyLevel | null | undefined,
  ceiling: SlackPrivacyLevel,
): SlackPrivacyLevel | null {
  if (patch === undefined) return current;
  return patch === null ? null : clampPrivacyLevel(patch, ceiling);
}

function resolvePatchedEmoji(
  current: string | null,
  patch: string | null | undefined,
): string | null {
  if (patch === undefined) return current;
  return patch === null ? null : normalizeCaptureEmoji(patch);
}

function mergePersonalSettings(
  current: SlackPersonalSettings,
  patch: SlackPersonalSettingsPatch,
  orgCeiling: SlackPrivacyLevel,
): SlackPersonalSettings {
  return {
    focusStatusEnabled: patch.focusStatusEnabled ?? current.focusStatusEnabled,
    dndEnabled: patch.dndEnabled ?? current.dndEnabled,
    privacyLevel: resolvePatchedPrivacyLevel(current.privacyLevel, patch.privacyLevel, orgCeiling),
    allowPersonalTitles: patch.allowPersonalTitles ?? current.allowPersonalTitles,
    workScheduleSyncEnabled: patch.workScheduleSyncEnabled ?? current.workScheduleSyncEnabled,
    personalCaptureEmoji: resolvePatchedEmoji(
      current.personalCaptureEmoji,
      patch.personalCaptureEmoji,
    ),
    paused: patch.paused ?? current.paused,
  };
}

function isPresenceUnexpired(
  presence: typeof slackPresenceState.$inferSelect | undefined,
  nowMs: number,
): boolean {
  if (!presence?.activeSource) return false;
  return presence.statusExpiration === null || presence.statusExpiration > Math.floor(nowMs / 1000);
}

interface PersonalSlackContext {
  readonly presence: typeof slackPresenceState.$inferSelect | undefined;
  readonly orgIntegration: typeof integration.$inferSelect | undefined;
  readonly slackAccount: typeof account.$inferSelect | undefined;
}

interface ContextIdentity {
  readonly workspaceName: string | null;
  readonly teamId: string | null;
  readonly organizationId: string | null;
}

function resolveContextIdentity(ctx: PersonalSlackContext): ContextIdentity {
  const conn = ctx.orgIntegration?.connection;
  return {
    workspaceName: conn?.account ?? null,
    teamId: ctx.presence?.teamId ?? conn?.externalWorkspaceId ?? null,
    organizationId: ctx.orgIntegration?.organizationId ?? ctx.presence?.organizationId ?? null,
  };
}

interface ActivePresenceFields {
  readonly activeSource: string | null;
  readonly statusText: string | null;
  readonly statusEmoji: string | null;
  readonly statusExpiration: number | null;
  readonly dndActive: boolean;
}

function readActivePresenceFields(
  presence: typeof slackPresenceState.$inferSelect | undefined,
  active: boolean,
): ActivePresenceFields {
  if (!active || !presence) {
    return {
      activeSource: null,
      statusText: null,
      statusEmoji: null,
      statusExpiration: null,
      dndActive: false,
    };
  }
  return {
    activeSource: presence.activeSource,
    statusText: presence.activeStatusText,
    statusEmoji: presence.activeStatusEmoji,
    statusExpiration: presence.statusExpiration,
    dndActive: presence.dndActive,
  };
}

function resolveEffectivePersonalStatus(
  hasPersonalLink: boolean,
  rawStatus: SlackConnectionStatus,
): SlackConnectionStatus {
  return hasPersonalLink && rawStatus === 'disconnected' ? 'connected' : rawStatus;
}

function buildPersonalSettingsView(
  ctx: PersonalSlackContext,
  userId: string,
): SlackPersonalSettingsView {
  const rawStatus = toConnectionStatus(ctx.orgIntegration);
  const orgSettings = readOrgSettings(ctx.orgIntegration?.config);
  const prefs = readUserPreferences(ctx.orgIntegration?.config, userId);
  const preferred = prefs.privacyLevel ?? ctx.presence?.privacyLevel ?? null;
  const allowPersonalTitles =
    prefs.allowPersonalTitles || ctx.presence?.allowPersonalTitles === true;
  const hasPersonalLink = hasUsablePersonalToken(ctx.slackAccount);
  const identity = resolveContextIdentity(ctx);
  const ceiling = orgSettings.privacyCeiling;
  return {
    status: resolveEffectivePersonalStatus(hasPersonalLink, rawStatus),
    hasPersonalLink,
    ...identity,
    orgCeiling: ceiling,
    effectiveOrgPrivacyLevel: clampPrivacyLevel(preferred ?? ceiling, ceiling),
    defaultCaptureEmoji: orgSettings.defaultCaptureEmoji,
    disconnectedMessage: rawStatus === 'error' ? SLACK_DISCONNECTED_COPY : null,
    settings: { ...prefs, privacyLevel: preferred, allowPersonalTitles },
  };
}

function buildPresenceSnapshot(
  ctx: PersonalSlackContext,
  userId: string,
  nowMs: number,
): SlackPresenceSnapshot {
  const orgSettings = readOrgSettings(ctx.orgIntegration?.config);
  const prefs = readUserPreferences(ctx.orgIntegration?.config, userId);
  const connected =
    hasUsablePersonalToken(ctx.slackAccount) && ctx.orgIntegration?.status !== 'error';
  const active = connected && !prefs.paused && isPresenceUnexpired(ctx.presence, nowMs);
  const identity = resolveContextIdentity(ctx);
  const ceiling = orgSettings.privacyCeiling;
  return {
    connected,
    paused: prefs.paused,
    active,
    focusStatusEnabled: prefs.focusStatusEnabled,
    dndEnabled: prefs.dndEnabled,
    workScheduleSyncEnabled: prefs.workScheduleSyncEnabled,
    teamId: identity.teamId,
    workspaceName: identity.workspaceName,
    ...readActivePresenceFields(ctx.presence, active),
    privacyLevel: prefs.privacyLevel,
    orgCeiling: ceiling,
    effectivePrivacyLevel: clampPrivacyLevel(prefs.privacyLevel ?? ceiling, ceiling),
    allowPersonalTitles: prefs.allowPersonalTitles,
    personalCaptureEmoji: prefs.personalCaptureEmoji,
  };
}

async function findOrgSlackIntegration(
  orgId: string,
  database: Database,
): Promise<typeof integration.$inferSelect | undefined> {
  const [row] = await database
    .select()
    .from(integration)
    .where(and(eq(integration.organizationId, orgId), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  return row;
}

/** Look up the caller's latest Slack presence row, org integration, and personal account. */
export async function findPersonalSlackContext(
  userId: string,
  database: Database,
): Promise<PersonalSlackContext> {
  const [presence] = await database
    .select()
    .from(slackPresenceState)
    .where(eq(slackPresenceState.userId, userId))
    .orderBy(desc(slackPresenceState.updatedAt))
    .limit(1);
  const [slackAccount] = await database
    .select()
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, 'slack')))
    .orderBy(desc(account.updatedAt))
    .limit(1);
  const orgIntegration = presence
    ? (
        await database
          .select()
          .from(integration)
          .where(eq(integration.id, presence.integrationId))
          .limit(1)
      )[0]
    : undefined;
  return { presence, orgIntegration, slackAccount };
}

/** Build a {@link SlackClient} from the caller's sealed `xoxp-` token, or `null` when absent. */
export async function resolveSlackUserClient(
  userId: string,
  slackUserId: string,
  database: Database = db,
): Promise<SlackClient | null> {
  const [row] = await database
    .select({ accessToken: account.accessToken })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, 'slack'),
        eq(account.accountId, slackUserId),
      ),
    )
    .limit(1);
  if (!row?.accessToken) return null;
  const token = unsealCredential(row.accessToken);
  return token === 'mock' ? new MockSlackClient() : new RealSlackClient({ token });
}

/** Load Org Settings → Connections → Slack state and channel binding count. */
export async function loadSlackOrgSettingsView(
  orgId: string,
  database: Database = db,
): Promise<SlackOrgSettingsView> {
  const row = await findOrgSlackIntegration(orgId, database);
  const status = toConnectionStatus(row);
  return {
    organizationId: orgId,
    status,
    workspaceName: row?.connection.account ?? null,
    teamId: row?.connection.externalWorkspaceId ?? null,
    disconnectedMessage: status === 'error' ? SLACK_DISCONNECTED_COPY : null,
    settings: readOrgSettings(row?.config),
    channelBindingsCount: 0,
  };
}

/** Update Org Settings → Connections → Slack and propagate `orgCeiling` to presence rows. */
export async function updateSlackOrgSettings(
  orgId: string,
  patch: SlackOrgSettingsPatch,
  database: Database = db,
): Promise<SlackOrgSettingsView> {
  const row = await findOrgSlackIntegration(orgId, database);
  if (!row) {
    throw new SlackPresenceSyncError(
      'slack_disconnected',
      'Connect Slack for this workspace before changing Slack settings.',
    );
  }
  const current = readOrgSettings(row.config);
  const next: SlackOrgSettings = {
    privacyCeiling: patch.privacyCeiling ?? current.privacyCeiling,
    defaultCaptureEmoji:
      patch.defaultCaptureEmoji !== undefined
        ? normalizeCaptureEmoji(patch.defaultCaptureEmoji)
        : current.defaultCaptureEmoji,
    publicUnfurlEnabled: patch.publicUnfurlEnabled ?? current.publicUnfurlEnabled,
    canvasRefreshEnabled: patch.canvasRefreshEnabled ?? current.canvasRefreshEnabled,
  };
  await database
    .update(integration)
    .set({ config: { ...row.config, slackOrgSettings: next } })
    .where(eq(integration.id, row.id));
  if (patch.privacyCeiling !== undefined) {
    await database
      .update(slackPresenceState)
      .set({ orgCeiling: next.privacyCeiling })
      .where(eq(slackPresenceState.organizationId, orgId));
  }
  return loadSlackOrgSettingsView(orgId, database);
}

/** Load Personal Settings → Connections → Slack state bounded by the org ceiling. */
export async function loadSlackPersonalSettingsView(
  userId: string,
  database: Database = db,
): Promise<SlackPersonalSettingsView> {
  return buildPersonalSettingsView(await findPersonalSlackContext(userId, database), userId);
}

/** Update personal Slack settings bounded by the linked organization's privacy ceiling. */
export async function updateSlackPersonalSettings(
  userId: string,
  patch: SlackPersonalSettingsPatch,
  database: Database = db,
): Promise<SlackPersonalSettingsView> {
  const ctx = await findPersonalSlackContext(userId, database);
  if (!ctx.orgIntegration) {
    throw new SlackPresenceSyncError(
      'slack_disconnected',
      'Link your Slack account in Settings before changing presence preferences.',
    );
  }
  const orgSettings = readOrgSettings(ctx.orgIntegration.config);
  const current = readUserPreferences(ctx.orgIntegration.config, userId);
  const next = mergePersonalSettings(current, patch, orgSettings.privacyCeiling);
  await database
    .update(integration)
    .set({
      config: {
        ...ctx.orgIntegration.config,
        slackUserPreferences: {
          ...extractUserPreferencesMap(ctx.orgIntegration.config),
          [userId]: next,
        },
      },
    })
    .where(eq(integration.id, ctx.orgIntegration.id));
  if (ctx.presence) {
    await database
      .update(slackPresenceState)
      .set({
        privacyLevel: next.privacyLevel ?? orgSettings.privacyCeiling,
        orgCeiling: orgSettings.privacyCeiling,
        allowPersonalTitles: next.allowPersonalTitles,
      })
      .where(eq(slackPresenceState.id, ctx.presence.id));
  }
  return loadSlackPersonalSettingsView(userId, database);
}

/** Load the caller's live Focus presence snapshot for `GET /v1/me/slack/presence`. */
export async function loadSlackPresenceSnapshot(
  userId: string,
  nowMs: number = Date.now(),
  database: Database = db,
): Promise<SlackPresenceSnapshot> {
  return buildPresenceSnapshot(await findPersonalSlackContext(userId, database), userId, nowMs);
}
