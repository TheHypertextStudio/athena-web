/**
 * Shared Slack settings and presence contracts, query keys, and typed HTTP helpers.
 *
 * @remarks
 * Mirrors `apps/api/src/routes/slack-settings.ts` so the org settings panel, personal settings
 * panel, and Immersive Focus presence indicator type-check cleanly before the coordinator mounts
 * the new router onto `AppType`. Once mounted, these four endpoint helpers swap 1-for-1 onto
 * `api.v1.orgs[':orgId'].integrations.slack.*` and `api.v1.me.slack.*`.
 */
import { z } from 'zod';

import { surfaceHeaders } from '@/lib/provenance/surface';
import { apiQueryOptions, STALE, type RpcResponse, unwrap } from '@/lib/query';

/** Closed enum for Focus status detail levels (shared by user limit and org ceiling). */
export const SlackPrivacyLevelSchema = z.enum(['generic', 'project', 'task']);

/** Focus status detail level or org privacy ceiling. */
export type SlackPrivacyLevel = z.infer<typeof SlackPrivacyLevelSchema>;

/** Connection health state returned by Slack settings endpoints. */
export const SlackConnectionStatusSchema = z.enum(['connected', 'error', 'disconnected']);

/** Connection health state. */
export type SlackConnectionStatus = z.infer<typeof SlackConnectionStatusSchema>;

/** Org-level Slack settings shape. */
export const SlackOrgSettingsSchema = z.object({
  privacyCeiling: SlackPrivacyLevelSchema,
  defaultCaptureEmoji: z.string(),
  publicUnfurlEnabled: z.boolean(),
  canvasRefreshEnabled: z.boolean(),
});

/** Org-level Slack settings object. */
export type SlackOrgSettings = z.infer<typeof SlackOrgSettingsSchema>;

/** Partial update accepted by org Slack settings `PATCH`. */
export interface SlackOrgSettingsPatch {
  readonly privacyCeiling?: SlackPrivacyLevel;
  readonly defaultCaptureEmoji?: string;
  readonly publicUnfurlEnabled?: boolean;
  readonly canvasRefreshEnabled?: boolean;
}

/** Response body for `GET`/`PATCH /v1/orgs/:orgId/integrations/slack/settings`. */
export const SlackOrgSettingsViewSchema = z.object({
  organizationId: z.string(),
  status: SlackConnectionStatusSchema,
  workspaceName: z.string().nullable(),
  teamId: z.string().nullable(),
  disconnectedMessage: z.string().nullable(),
  settings: SlackOrgSettingsSchema,
  channelBindingsCount: z.number().int().nonnegative(),
});

/** Org Slack settings view payload. */
export type SlackOrgSettingsView = z.infer<typeof SlackOrgSettingsViewSchema>;

/** Personal Slack settings shape. */
export const SlackPersonalSettingsSchema = z.object({
  focusStatusEnabled: z.boolean(),
  dndEnabled: z.boolean(),
  privacyLevel: SlackPrivacyLevelSchema.nullable(),
  allowPersonalTitles: z.boolean(),
  workScheduleSyncEnabled: z.boolean(),
  personalCaptureEmoji: z.string().nullable(),
  paused: z.boolean(),
});

/** Personal Slack settings object. */
export type SlackPersonalSettings = z.infer<typeof SlackPersonalSettingsSchema>;

/** Partial update accepted by personal Slack settings `PATCH`. */
export interface SlackPersonalSettingsPatch {
  readonly focusStatusEnabled?: boolean;
  readonly dndEnabled?: boolean;
  readonly privacyLevel?: SlackPrivacyLevel | null;
  readonly allowPersonalTitles?: boolean;
  readonly workScheduleSyncEnabled?: boolean;
  readonly personalCaptureEmoji?: string | null;
  readonly paused?: boolean;
}

/** Response body for `GET`/`PATCH /v1/me/slack/settings`. */
export const SlackPersonalSettingsViewSchema = z.object({
  status: SlackConnectionStatusSchema,
  hasPersonalLink: z.boolean(),
  workspaceName: z.string().nullable(),
  teamId: z.string().nullable(),
  organizationId: z.string().nullable(),
  orgCeiling: SlackPrivacyLevelSchema,
  effectiveOrgPrivacyLevel: SlackPrivacyLevelSchema,
  defaultCaptureEmoji: z.string(),
  disconnectedMessage: z.string().nullable(),
  settings: SlackPersonalSettingsSchema,
});

/** Personal Slack settings view payload. */
export type SlackPersonalSettingsView = z.infer<typeof SlackPersonalSettingsViewSchema>;

/** Live Focus presence snapshot returned by `GET /v1/me/slack/presence`. */
export const SlackPresenceSnapshotSchema = z.object({
  connected: z.boolean(),
  paused: z.boolean(),
  active: z.boolean(),
  focusStatusEnabled: z.boolean(),
  dndEnabled: z.boolean(),
  workScheduleSyncEnabled: z.boolean(),
  teamId: z.string().nullable(),
  workspaceName: z.string().nullable(),
  activeSource: z.string().nullable(),
  statusText: z.string().nullable(),
  statusEmoji: z.string().nullable(),
  statusExpiration: z.number().int().nonnegative().nullable(),
  dndActive: z.boolean(),
  privacyLevel: SlackPrivacyLevelSchema.nullable(),
  orgCeiling: SlackPrivacyLevelSchema,
  effectivePrivacyLevel: SlackPrivacyLevelSchema,
  allowPersonalTitles: z.boolean(),
  personalCaptureEmoji: z.string().nullable(),
});

/** Live Focus presence snapshot. */
export type SlackPresenceSnapshot = z.infer<typeof SlackPresenceSnapshotSchema>;

/** Ordered specificity rank for disabling options above the org privacy ceiling. */
export const SLACK_PRIVACY_RANK: Readonly<Record<SlackPrivacyLevel, number>> = {
  generic: 0,
  project: 1,
  task: 2,
};

/** One selectable privacy level option for Settings selectors. */
export interface SlackPrivacyOption {
  readonly value: SlackPrivacyLevel;
  readonly ceilingLabel: string;
  readonly personalLabel: string;
  readonly preview: string;
}

/** Canonical ordered options matching Section 4.6 of the Slack design brief. */
export const SLACK_PRIVACY_OPTIONS: readonly SlackPrivacyOption[] = [
  {
    value: 'generic',
    ceilingLabel: 'Generic only',
    personalLabel: 'Generic only',
    preview: 'Focusing',
  },
  {
    value: 'project',
    ceilingLabel: 'Up to project name',
    personalLabel: 'Up to project name',
    preview: 'Focusing · Project',
  },
  {
    value: 'task',
    ceilingLabel: 'Allow task titles',
    personalLabel: 'Exact task title',
    preview: 'Focusing · Task title',
  },
];

/** Preset standard capture emojis offered alongside arbitrary custom emoji input. */
export const COMMON_CAPTURE_EMOJIS: readonly string[] = [
  'pushpin',
  'ticket',
  'memo',
  'bookmark',
  'hammer_and_wrench',
  'white_check_mark',
];

/** Query keys scoped to Slack org settings, personal settings, and live Focus presence. */
export const slackQueryKeys = {
  orgSettings: (orgId: string) => ['org', orgId, 'integrations', 'slack', 'settings'] as const,
  personalSettings: () => ['me', 'slack', 'settings'] as const,
  presence: () => ['me', 'slack', 'presence'] as const,
};

async function slackRequest<T>(
  path: string,
  schema: z.ZodType<T>,
  init?: RequestInit,
): Promise<RpcResponse<T>> {
  const headers = new Headers(init?.headers);
  for (const [key, value] of Object.entries(surfaceHeaders())) {
    headers.set(key, value);
  }
  if (init?.body && !headers.has('content-type')) {
    headers.set('content-type', 'application/json');
  }
  const response = await fetch(path, {
    ...init,
    credentials: 'include',
    headers,
  });
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      url: response.url,
      json: async () => (await response.json()) as T,
    };
  }
  const raw: unknown = await response.json();
  const parsed = schema.parse(raw);
  return {
    ok: true,
    status: response.status,
    url: response.url,
    json: () => Promise.resolve(parsed),
  };
}

/** Query definition for `GET /v1/orgs/:orgId/integrations/slack/settings`. */
export function slackOrgSettingsQuery(orgId: string) {
  return apiQueryOptions(
    slackQueryKeys.orgSettings(orgId),
    () => slackRequest(`/v1/orgs/${orgId}/integrations/slack/settings`, SlackOrgSettingsViewSchema),
    'Could not load workspace Slack settings.',
    { staleTime: STALE.standard },
  );
}

/** Send `PATCH /v1/orgs/:orgId/integrations/slack/settings`. */
export async function patchSlackOrgSettings(
  orgId: string,
  patch: SlackOrgSettingsPatch,
): Promise<SlackOrgSettingsView> {
  return unwrap(
    () =>
      slackRequest(`/v1/orgs/${orgId}/integrations/slack/settings`, SlackOrgSettingsViewSchema, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    'Could not save workspace Slack settings.',
  );
}

/** Query definition for `GET /v1/me/slack/settings`. */
export function slackPersonalSettingsQuery() {
  return apiQueryOptions(
    slackQueryKeys.personalSettings(),
    () => slackRequest('/v1/me/slack/settings', SlackPersonalSettingsViewSchema),
    'Could not load personal Slack settings.',
    { staleTime: STALE.standard },
  );
}

/** Send `PATCH /v1/me/slack/settings`. */
export async function patchSlackPersonalSettings(
  patch: SlackPersonalSettingsPatch,
): Promise<SlackPersonalSettingsView> {
  return unwrap(
    () =>
      slackRequest('/v1/me/slack/settings', SlackPersonalSettingsViewSchema, {
        method: 'PATCH',
        body: JSON.stringify(patch),
      }),
    'Could not save personal Slack settings.',
  );
}

/** Query definition for `GET /v1/me/slack/presence`. */
export function slackPresenceQuery() {
  return apiQueryOptions(
    slackQueryKeys.presence(),
    () => slackRequest('/v1/me/slack/presence', SlackPresenceSnapshotSchema),
    'Could not load Slack presence status.',
    { staleTime: STALE.volatile },
  );
}

/** Send `PATCH /v1/me/slack/presence`. */
export async function postSlackPresencePause(paused: boolean): Promise<SlackPresenceSnapshot> {
  return unwrap(
    () =>
      slackRequest('/v1/me/slack/presence', SlackPresenceSnapshotSchema, {
        method: 'PATCH',
        body: JSON.stringify({ paused }),
      }),
    paused ? 'Could not pause Slack sync.' : 'Could not resume Slack sync.',
  );
}

/** OAuth authorize URL response for Slack install and personal link flows. */
export const SlackConnectUrlSchema = z.object({ url: z.url() });

/** OAuth authorize URL response shape. */
export type SlackConnectUrl = z.infer<typeof SlackConnectUrlSchema>;

/** Request a signed workspace bot install URL from `GET /v1/orgs/:orgId/integrations/slack/install-url`. */
export async function fetchSlackOrgInstallUrl(orgId: string): Promise<SlackConnectUrl> {
  return unwrap(
    () =>
      slackRequest(
        `/v1/orgs/${encodeURIComponent(orgId)}/integrations/slack/install-url`,
        SlackConnectUrlSchema,
      ),
    'Could not start the Slack workspace connection.',
  );
}

/** Request a signed personal Slack link URL from `GET /v1/me/slack/connect`. */
export async function fetchSlackPersonalConnectUrl(orgId?: string): Promise<SlackConnectUrl> {
  const query = orgId ? `?orgId=${encodeURIComponent(orgId)}` : '';
  return unwrap(
    () => slackRequest(`/v1/me/slack/connect${query}`, SlackConnectUrlSchema),
    'Could not start your personal Slack connection.',
  );
}

/** Normalize a capture reaction emoji shortcode for clean display. */
export function formatEmojiLabel(emoji: string): string {
  const trimmed = emoji.trim();
  if (!trimmed) return ':pushpin:';
  if (/^[a-zA-Z0-9_+-]+$/.test(trimmed)) return `:${trimmed}:`;
  return trimmed;
}
