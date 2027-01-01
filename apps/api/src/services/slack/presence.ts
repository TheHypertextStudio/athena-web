/**
 * `@docket/api` — Slack presence, Work Schedule, and saved Places outward sync service.
 *
 * @remarks
 * Implements the settled Focus presence privacy contract from
 * `docs/design/proposals/2026-12-28-slack-integration-design-brief.md` (§4.6, §5.3, §5.4, §6):
 *
 * - Three privacy levels: `'generic'` (`Focusing`), `'project'` (`Focusing · <Project>`), and
 *   `'task'` (`Focusing · <Task>`).
 * - Org work defaults to the **highest detail level allowed by the org privacy ceiling**
 *   (`generic` | `project` | `task`) when the user has not chosen a stricter personal limit.
 * - Personal-workspace tasks default to `'generic'` (`Focusing`) unless the user explicitly
 *   enables `allowPersonalTitles`.
 * - Outward only: Focus timers, pinned timeboxes, dated days off (OOO), and saved Places push
 *   to Slack (`users.profile.set` + optional `dnd.setSnooze`). Slack status edits never modify
 *   Docket's canonical Work Schedule.
 */
import { db, type Database } from '@docket/db';
import { SlackApiError, type SlackClient } from '@docket/integrations';

import {
  clampPrivacyLevel,
  DEFAULT_DAY_OFF_STATUS_EMOJI,
  DEFAULT_MOBILE_STATUS_EMOJI,
  DEFAULT_PLACE_STATUS_EMOJI,
  normalizeProfileStatusEmoji,
  PRIVACY_RANK,
  toPresenceSyncError,
  type SlackPrivacyLevel,
} from './presence-core';
import {
  createDrizzleSlackPresenceStore,
  findPersonalSlackContext,
  loadSlackPresenceSnapshot,
  resolveSlackUserClient,
  updateSlackPersonalSettings,
  type SlackPresenceSnapshot,
  type SlackPresenceStateRecord,
  type SlackPresenceStore,
} from './presence-settings';

export * from './presence-settings';

const SLACK_STATUS_TEXT_MAX_LEN = 100;

/** Input to {@link resolveEffectiveFocusStatus}. */
export interface ResolveEffectiveFocusStatusInput {
  readonly isPersonalWorkspace: boolean;
  readonly orgCeiling: SlackPrivacyLevel;
  readonly userPrivacyLevel?: SlackPrivacyLevel | null;
  readonly allowPersonalTitles?: boolean;
  readonly projectName?: string | null;
  readonly taskTitle?: string | null;
  readonly statusEmoji?: string | null;
}

/** Result returned by {@link resolveEffectiveFocusStatus}. */
export interface ResolvedFocusStatus {
  readonly effectiveLevel: SlackPrivacyLevel;
  readonly requestedLevel: SlackPrivacyLevel;
  readonly clampedByOrgCeiling: boolean;
  readonly statusText: string;
  readonly statusEmoji: string;
}

/** Input for {@link syncFocusPresenceStart}. */
export interface SyncFocusPresenceStartInput {
  readonly client: SlackClient;
  readonly store?: SlackPresenceStore;
  readonly organizationId: string;
  readonly userId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly isPersonalWorkspace: boolean;
  readonly orgCeiling: SlackPrivacyLevel;
  readonly userPrivacyLevel?: SlackPrivacyLevel | null;
  readonly allowPersonalTitles?: boolean;
  readonly focusStatusEnabled?: boolean;
  readonly enableDnd?: boolean;
  readonly paused?: boolean;
  readonly projectName?: string | null;
  readonly taskTitle?: string | null;
  readonly statusEmoji?: string | null;
  readonly endsAt: Date;
  readonly now?: Date;
}

/** Output of {@link syncFocusPresenceStart}. */
export interface SyncFocusPresenceStartResult {
  readonly synced: boolean;
  readonly skipReason: 'paused' | 'disabled' | null;
  readonly status: ResolvedFocusStatus;
  readonly statusExpiration: number | null;
  readonly dndActive: boolean;
}

/** Input for {@link syncFocusPresenceClear}. */
export interface SyncFocusPresenceClearInput {
  readonly client: SlackClient;
  readonly store?: SlackPresenceStore;
  readonly organizationId: string;
  readonly userId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly orgCeiling?: SlackPrivacyLevel;
  readonly privacyLevel?: SlackPrivacyLevel;
  readonly allowPersonalTitles?: boolean;
  readonly endDnd?: boolean;
}

/** Output of {@link syncFocusPresenceClear}. */
export interface SyncFocusPresenceClearResult {
  readonly cleared: boolean;
  readonly dndEnded: boolean;
}

/** Dated day-off (OOO) outward projection. */
export interface WorkScheduleDayOffProjection {
  readonly kind: 'day_off';
  readonly until: Date | null;
  readonly label?: string | null;
}

/** Active saved Place outward projection. */
export interface WorkSchedulePlaceProjection {
  readonly kind: 'place';
  readonly placeName: string;
  readonly until: Date | null;
}

/** Active mobile work state outward projection. */
export interface WorkScheduleMobileProjection {
  readonly kind: 'mobile';
  readonly until: Date | null;
}

/** No scheduled location currently applies. */
export interface WorkScheduleNoneProjection {
  readonly kind: 'none';
}

/** Outward Work Schedule or Place projection sent to Slack. */
export type WorkSchedulePresenceProjection =
  | WorkScheduleDayOffProjection
  | WorkSchedulePlaceProjection
  | WorkScheduleMobileProjection
  | WorkScheduleNoneProjection;

/** Input for {@link syncWorkSchedulePresence}. */
export interface SyncWorkSchedulePresenceInput {
  readonly client: SlackClient;
  readonly store?: SlackPresenceStore;
  readonly organizationId: string;
  readonly userId: string;
  readonly integrationId: string;
  readonly teamId: string;
  readonly slackUserId: string;
  readonly orgCeiling?: SlackPrivacyLevel;
  readonly privacyLevel?: SlackPrivacyLevel;
  readonly allowPersonalTitles?: boolean;
  readonly workScheduleSyncEnabled?: boolean;
  readonly paused?: boolean;
  readonly projection: WorkSchedulePresenceProjection;
  readonly now?: Date;
}

/** Output of {@link syncWorkSchedulePresence}. */
export interface SyncWorkSchedulePresenceResult {
  readonly synced: boolean;
  readonly cleared: boolean;
  readonly skipReason: 'paused' | 'disabled' | 'focus_active' | 'not_schedule_owned' | null;
  readonly activeSource: string | null;
  readonly statusText: string | null;
  readonly statusEmoji: string | null;
  readonly statusExpiration: number | null;
}

interface FormattedFocusStatus {
  readonly effectiveLevel: SlackPrivacyLevel;
  readonly statusText: string;
}

interface ScheduleStatusPayload {
  readonly activeSource: string;
  readonly statusText: string;
  readonly statusEmoji: string;
  readonly statusExpiration: number;
}

function truncateStatusText(text: string): string {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (normalized.length <= SLACK_STATUS_TEXT_MAX_LEN) return normalized;
  return `${normalized.slice(0, SLACK_STATUS_TEXT_MAX_LEN - 1).trimEnd()}…`;
}

function cleanLabel(value: string | null | undefined): string | null {
  const trimmed = value?.replace(/\s+/g, ' ').trim() ?? '';
  return trimmed.length > 0 ? trimmed : null;
}

function formatFocusStatusText(
  level: SlackPrivacyLevel,
  projectName: string | null,
  taskTitle: string | null,
): FormattedFocusStatus {
  if (level === 'task' && taskTitle) {
    return { effectiveLevel: 'task', statusText: truncateStatusText(`Focusing · ${taskTitle}`) };
  }
  if ((level === 'task' || level === 'project') && projectName) {
    return {
      effectiveLevel: 'project',
      statusText: truncateStatusText(`Focusing · ${projectName}`),
    };
  }
  return { effectiveLevel: 'generic', statusText: 'Focusing' };
}

/** Pure resolver implementing the settled Focus status privacy contract. */
export function resolveEffectiveFocusStatus(
  input: ResolveEffectiveFocusStatusInput,
): ResolvedFocusStatus {
  const statusEmoji = normalizeProfileStatusEmoji(input.statusEmoji);
  if (input.isPersonalWorkspace && input.allowPersonalTitles !== true) {
    return {
      effectiveLevel: 'generic',
      requestedLevel: 'generic',
      clampedByOrgCeiling: false,
      statusText: 'Focusing',
      statusEmoji,
    };
  }
  const requestedLevel = input.userPrivacyLevel ?? input.orgCeiling;
  const ceilingLevel = clampPrivacyLevel(requestedLevel, input.orgCeiling);
  const formatted = formatFocusStatusText(
    ceilingLevel,
    cleanLabel(input.projectName),
    cleanLabel(input.taskTitle),
  );
  return {
    effectiveLevel: formatted.effectiveLevel,
    requestedLevel,
    clampedByOrgCeiling: PRIVACY_RANK[ceilingLevel] < PRIVACY_RANK[requestedLevel],
    statusText: formatted.statusText,
    statusEmoji,
  };
}

function defaultStore(store: SlackPresenceStore | undefined): SlackPresenceStore {
  return store ?? createDrizzleSlackPresenceStore();
}

/** Push an active Immersive Focus session or pinned timebox to Slack status and optional DND. */
export async function syncFocusPresenceStart(
  input: SyncFocusPresenceStartInput,
): Promise<SyncFocusPresenceStartResult> {
  const status = resolveEffectiveFocusStatus(input);
  if (input.paused === true) {
    return {
      synced: false,
      skipReason: 'paused',
      status,
      statusExpiration: null,
      dndActive: false,
    };
  }
  if (input.focusStatusEnabled === false) {
    return {
      synced: false,
      skipReason: 'disabled',
      status,
      statusExpiration: null,
      dndActive: false,
    };
  }
  const now = input.now ?? new Date();
  const statusExpiration = Math.max(
    Math.floor(now.getTime() / 1000) + 60,
    Math.floor(input.endsAt.getTime() / 1000),
  );
  const enableDnd = input.enableDnd === true;
  const snoozeMinutes = Math.max(1, Math.ceil((input.endsAt.getTime() - now.getTime()) / 60_000));
  try {
    await input.client.usersProfileSet({
      profile: { statusText: status.statusText, statusEmoji: status.statusEmoji, statusExpiration },
    });
    if (enableDnd) await input.client.dndSetSnooze({ numMinutes: snoozeMinutes });
  } catch (error) {
    throw toPresenceSyncError(error);
  }
  await defaultStore(input.store).upsert({
    organizationId: input.organizationId,
    userId: input.userId,
    integrationId: input.integrationId,
    teamId: input.teamId,
    slackUserId: input.slackUserId,
    privacyLevel: input.userPrivacyLevel ?? input.orgCeiling,
    orgCeiling: input.orgCeiling,
    allowPersonalTitles: input.allowPersonalTitles === true,
    activeSource: 'focus',
    activeStatusText: status.statusText,
    activeStatusEmoji: status.statusEmoji,
    statusExpiration,
    dndActive: enableDnd,
  });
  return { synced: true, skipReason: null, status, statusExpiration, dndActive: enableDnd };
}

function buildClearedRecord(
  input: SyncFocusPresenceClearInput,
  existing: SlackPresenceStateRecord | null,
): SlackPresenceStateRecord {
  return {
    organizationId: input.organizationId,
    userId: input.userId,
    integrationId: input.integrationId,
    teamId: input.teamId,
    slackUserId: input.slackUserId,
    privacyLevel: input.privacyLevel ?? existing?.privacyLevel ?? 'project',
    orgCeiling: input.orgCeiling ?? existing?.orgCeiling ?? 'task',
    allowPersonalTitles: input.allowPersonalTitles ?? existing?.allowPersonalTitles ?? false,
    activeSource: null,
    activeStatusText: null,
    activeStatusEmoji: null,
    statusExpiration: null,
    dndActive: false,
  };
}

/**
 * End the Do Not Disturb snooze, treating one the person already ended as done.
 *
 * @param client - Slack client holding the person's own grant.
 */
export async function endSnoozeIfActive(client: SlackClient): Promise<void> {
  try {
    await client.dndEndSnooze();
  } catch (error) {
    if (!(error instanceof SlackApiError && error.code === 'snooze_not_active')) throw error;
  }
}

/** Explicitly clear Slack status and end DND snooze when a Focus session pauses or completes. */
export async function syncFocusPresenceClear(
  input: SyncFocusPresenceClearInput,
): Promise<SyncFocusPresenceClearResult> {
  const store = defaultStore(input.store);
  const existing = await store.get(input.userId, input.teamId);
  const shouldEndDnd = input.endDnd ?? existing?.dndActive === true;
  try {
    await input.client.usersProfileSet({
      profile: { statusText: '', statusEmoji: '', statusExpiration: 0 },
    });
    if (shouldEndDnd) await endSnoozeIfActive(input.client);
  } catch (error) {
    throw toPresenceSyncError(error);
  }
  await store.upsert(buildClearedRecord(input, existing));
  return { cleared: true, dndEnded: shouldEndDnd };
}

function epochOrZero(date: Date | null): number {
  return date ? Math.floor(date.getTime() / 1000) : 0;
}

function buildScheduleStatusPayload(
  projection: WorkSchedulePresenceProjection,
): ScheduleStatusPayload | null {
  switch (projection.kind) {
    case 'day_off':
      return {
        activeSource: 'work_schedule:day_off',
        statusText: truncateStatusText(cleanLabel(projection.label) ?? 'Out of office'),
        statusEmoji: DEFAULT_DAY_OFF_STATUS_EMOJI,
        statusExpiration: epochOrZero(projection.until),
      };
    case 'place': {
      const place = cleanLabel(projection.placeName);
      if (!place) return null;
      return {
        activeSource: 'work_schedule:place',
        statusText: truncateStatusText(`Working from ${place}`),
        statusEmoji: DEFAULT_PLACE_STATUS_EMOJI,
        statusExpiration: epochOrZero(projection.until),
      };
    }
    case 'mobile':
      return {
        activeSource: 'work_schedule:mobile',
        statusText: 'Mobile',
        statusEmoji: DEFAULT_MOBILE_STATUS_EMOJI,
        statusExpiration: epochOrZero(projection.until),
      };
    case 'none':
      return null;
  }
}

function skippedScheduleResult(
  skipReason: 'paused' | 'disabled' | 'focus_active' | 'not_schedule_owned',
  existing?: SlackPresenceStateRecord | null,
): SyncWorkSchedulePresenceResult {
  return {
    synced: false,
    cleared: false,
    skipReason,
    activeSource: existing?.activeSource ?? null,
    statusText: existing?.activeStatusText ?? null,
    statusEmoji: existing?.activeStatusEmoji ?? null,
    statusExpiration: existing?.statusExpiration ?? null,
  };
}

function isFocusActive(existing: SlackPresenceStateRecord | null, now: Date): boolean {
  if (existing?.activeSource !== 'focus') return false;
  return (
    existing.statusExpiration === null ||
    existing.statusExpiration > Math.floor(now.getTime() / 1000)
  );
}

function scheduleRecordMeta(
  input: SyncWorkSchedulePresenceInput,
  existing: SlackPresenceStateRecord | null,
): Pick<
  SlackPresenceStateRecord,
  | 'organizationId'
  | 'userId'
  | 'integrationId'
  | 'teamId'
  | 'slackUserId'
  | 'privacyLevel'
  | 'orgCeiling'
  | 'allowPersonalTitles'
  | 'dndActive'
> {
  return {
    organizationId: input.organizationId,
    userId: input.userId,
    integrationId: input.integrationId,
    teamId: input.teamId,
    slackUserId: input.slackUserId,
    privacyLevel: input.privacyLevel ?? existing?.privacyLevel ?? 'project',
    orgCeiling: input.orgCeiling ?? existing?.orgCeiling ?? 'task',
    allowPersonalTitles: input.allowPersonalTitles ?? existing?.allowPersonalTitles ?? false,
    dndActive: existing?.dndActive ?? false,
  };
}

async function clearScheduleOwnedStatus(
  input: SyncWorkSchedulePresenceInput,
  store: SlackPresenceStore,
  existing: SlackPresenceStateRecord | null,
): Promise<SyncWorkSchedulePresenceResult> {
  if (!existing?.activeSource?.startsWith('work_schedule:')) {
    return skippedScheduleResult('not_schedule_owned', existing);
  }
  try {
    await input.client.usersProfileSet({
      profile: { statusText: '', statusEmoji: '', statusExpiration: 0 },
    });
  } catch (error) {
    throw toPresenceSyncError(error);
  }
  await store.upsert({
    ...scheduleRecordMeta(input, existing),
    activeSource: null,
    activeStatusText: null,
    activeStatusEmoji: null,
    statusExpiration: null,
  });
  return {
    synced: false,
    cleared: true,
    skipReason: null,
    activeSource: null,
    statusText: null,
    statusEmoji: null,
    statusExpiration: null,
  };
}

async function applyScheduleStatus(
  input: SyncWorkSchedulePresenceInput,
  store: SlackPresenceStore,
  existing: SlackPresenceStateRecord | null,
  payload: ScheduleStatusPayload,
): Promise<SyncWorkSchedulePresenceResult> {
  try {
    await input.client.usersProfileSet({
      profile: {
        statusText: payload.statusText,
        statusEmoji: payload.statusEmoji,
        statusExpiration: payload.statusExpiration,
      },
    });
  } catch (error) {
    throw toPresenceSyncError(error);
  }
  const statusExpiration = payload.statusExpiration > 0 ? payload.statusExpiration : null;
  await store.upsert({
    ...scheduleRecordMeta(input, existing),
    activeSource: payload.activeSource,
    activeStatusText: payload.statusText,
    activeStatusEmoji: payload.statusEmoji,
    statusExpiration,
  });
  return {
    synced: true,
    cleared: false,
    skipReason: null,
    activeSource: payload.activeSource,
    statusText: payload.statusText,
    statusEmoji: payload.statusEmoji,
    statusExpiration,
  };
}

/**
 * Project dated days off (OOO) and active saved Places outward to Slack.
 *
 * @remarks
 * Never writes back to Docket's Work Schedule. Yields while an unexpired Immersive Focus
 * session owns the Slack status, and clears only schedule-owned statuses on `'none'`.
 */
export async function syncWorkSchedulePresence(
  input: SyncWorkSchedulePresenceInput,
): Promise<SyncWorkSchedulePresenceResult> {
  if (input.paused === true) return skippedScheduleResult('paused');
  if (input.workScheduleSyncEnabled === false) return skippedScheduleResult('disabled');
  const store = defaultStore(input.store);
  const existing = await store.get(input.userId, input.teamId);
  if (isFocusActive(existing, input.now ?? new Date())) {
    return skippedScheduleResult('focus_active', existing);
  }
  const payload = buildScheduleStatusPayload(input.projection);
  if (!payload) return clearScheduleOwnedStatus(input, store, existing);
  return applyScheduleStatus(input, store, existing, payload);
}

/** Pause or resume outward Slack presence sync, clearing active status/DND when pausing. */
export async function setSlackPresencePaused(
  userId: string,
  paused: boolean,
  database: Database = db,
): Promise<SlackPresenceSnapshot> {
  const { presence } = await findPersonalSlackContext(userId, database);
  await updateSlackPersonalSettings(userId, { paused }, database);
  if (paused && presence?.activeSource) {
    const client = await resolveSlackUserClient(userId, presence.slackUserId, database);
    if (client) {
      await syncFocusPresenceClear({
        client,
        store: createDrizzleSlackPresenceStore(database),
        organizationId: presence.organizationId,
        userId: presence.userId,
        integrationId: presence.integrationId,
        teamId: presence.teamId,
        slackUserId: presence.slackUserId,
        orgCeiling: presence.orgCeiling,
        privacyLevel: presence.privacyLevel,
        allowPersonalTitles: presence.allowPersonalTitles,
        endDnd: presence.dndActive,
      });
    }
  }
  return loadSlackPresenceSnapshot(userId, Date.now(), database);
}
