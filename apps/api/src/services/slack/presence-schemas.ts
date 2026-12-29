/**
 * `@docket/api` — Zod request/response schemas for Slack presence and settings endpoints.
 */
import { z } from 'zod';

import {
  DEFAULT_CAPTURE_EMOJI,
  SlackCaptureEmojiSchema,
  SlackPrivacyLevelSchema,
} from './presence-core';

/** Org-level Slack settings persisted under `integration.config.slackOrgSettings`. */
export const SlackOrgSettingsSchema = z.object({
  privacyCeiling: SlackPrivacyLevelSchema.default('task'),
  defaultCaptureEmoji: SlackCaptureEmojiSchema.default(DEFAULT_CAPTURE_EMOJI),
  publicUnfurlEnabled: z.boolean().default(true),
  canvasRefreshEnabled: z.boolean().default(true),
});

/** Validated org-level Slack settings. */
export type SlackOrgSettings = z.infer<typeof SlackOrgSettingsSchema>;

/** Partial update accepted by `PATCH /v1/orgs/:orgId/integrations/slack/settings`. */
export const SlackOrgSettingsPatchSchema = z
  .object({
    privacyCeiling: SlackPrivacyLevelSchema.optional(),
    defaultCaptureEmoji: SlackCaptureEmojiSchema.optional(),
    publicUnfurlEnabled: z.boolean().optional(),
    canvasRefreshEnabled: z.boolean().optional(),
  })
  .strict();

/** Patch payload for org-level Slack settings. */
export type SlackOrgSettingsPatch = z.infer<typeof SlackOrgSettingsPatchSchema>;

/** Personal Slack settings persisted per user on the linked workspace integration. */
export const SlackPersonalSettingsSchema = z.object({
  focusStatusEnabled: z.boolean().default(true),
  dndEnabled: z.boolean().default(true),
  privacyLevel: SlackPrivacyLevelSchema.nullable().default(null),
  allowPersonalTitles: z.boolean().default(false),
  workScheduleSyncEnabled: z.boolean().default(true),
  personalCaptureEmoji: SlackCaptureEmojiSchema.nullable().default(null),
  paused: z.boolean().default(false),
});

/** Validated personal Slack settings. */
export type SlackPersonalSettings = z.infer<typeof SlackPersonalSettingsSchema>;

/** Partial update accepted by `PATCH /v1/me/slack/settings`. */
export const SlackPersonalSettingsPatchSchema = z
  .object({
    focusStatusEnabled: z.boolean().optional(),
    dndEnabled: z.boolean().optional(),
    privacyLevel: SlackPrivacyLevelSchema.nullable().optional(),
    allowPersonalTitles: z.boolean().optional(),
    workScheduleSyncEnabled: z.boolean().optional(),
    personalCaptureEmoji: SlackCaptureEmojiSchema.nullable().optional(),
    paused: z.boolean().optional(),
  })
  .strict();

/** Patch payload for personal Slack settings. */
export type SlackPersonalSettingsPatch = z.infer<typeof SlackPersonalSettingsPatchSchema>;

/** Request body for one-click pause/resume sync. */
export const SlackPausePresenceBodySchema = z.object({ paused: z.boolean() }).strict();

/** Connection status value returned to Settings surfaces. */
export const SlackConnectionStatusSchema = z.enum(['connected', 'error', 'disconnected']);

/** Connection status value. */
export type SlackConnectionStatus = z.infer<typeof SlackConnectionStatusSchema>;

/** Full response contract for `GET /v1/orgs/:orgId/integrations/slack/settings`. */
export const SlackOrgSettingsViewSchema = z.object({
  organizationId: z.string(),
  status: SlackConnectionStatusSchema,
  workspaceName: z.string().nullable(),
  teamId: z.string().nullable(),
  disconnectedMessage: z.string().nullable(),
  settings: SlackOrgSettingsSchema,
  channelBindingsCount: z.number().int().nonnegative(),
});

/** Response body for org Slack settings. */
export type SlackOrgSettingsView = z.infer<typeof SlackOrgSettingsViewSchema>;

/** Full response contract for `GET /v1/me/slack/settings`. */
export const SlackPersonalSettingsViewSchema = z.object({
  status: SlackConnectionStatusSchema,
  hasPersonalToken: z.boolean(),
  workspaceName: z.string().nullable(),
  teamId: z.string().nullable(),
  organizationId: z.string().nullable(),
  orgCeiling: SlackPrivacyLevelSchema,
  effectiveOrgPrivacyLevel: SlackPrivacyLevelSchema,
  defaultCaptureEmoji: z.string(),
  disconnectedMessage: z.string().nullable(),
  settings: SlackPersonalSettingsSchema,
});

/** Response body for personal Slack settings. */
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
