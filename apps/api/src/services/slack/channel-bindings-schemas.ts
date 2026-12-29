/**
 * `@docket/api` — Zod request/response schemas and view types for Slack channel bindings.
 */
import type { slackChannelBinding, SlackBindingTargetKind, SlackBroadcastMode } from '@docket/db';
import { z } from 'zod';

/** Closed enum of Docket work-object kinds eligible for channel binding. */
export const SlackBindingTargetKindSchema = z.enum(['project', 'initiative', 'program', 'team']);

/** Closed enum of per-channel Anchor Card broadcast modes. */
export const SlackBroadcastModeSchema = z.enum(['contextual', 'always_broadcast', 'always_thread']);

/** Persisted `slack_channel_binding` row type. */
export type SlackChannelBindingRow = typeof slackChannelBinding.$inferSelect;

/** Serialized binding record returned to Settings UI and API callers. */
export const SlackChannelBindingViewSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  integrationId: z.string(),
  teamId: z.string(),
  channelId: z.string(),
  channelName: z.string(),
  targetKind: SlackBindingTargetKindSchema,
  targetId: z.string(),
  targetName: z.string(),
  targetLabel: z.string(),
  broadcastMode: SlackBroadcastModeSchema,
  canvasEnabled: z.boolean(),
  canvasId: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** Serialized channel binding view. */
export type SlackChannelBindingView = z.infer<typeof SlackChannelBindingViewSchema>;

/** Response envelope for `GET /bindings`. */
export const SlackChannelBindingListOutSchema = z.object({
  bindings: z.array(SlackChannelBindingViewSchema),
  hasPaidCanvasPlan: z.boolean(),
  teamId: z.string().nullable(),
});

/** Response envelope for listing channel bindings. */
export type SlackChannelBindingListOut = z.infer<typeof SlackChannelBindingListOutSchema>;

/** One bindable Docket work object returned to Settings pickers. */
export const SlackChannelBindingTargetOptionSchema = z.object({
  kind: SlackBindingTargetKindSchema,
  id: z.string(),
  name: z.string(),
  label: z.string(),
});

/** One bindable target option. */
export type SlackChannelBindingTargetOption = z.infer<typeof SlackChannelBindingTargetOptionSchema>;

/** Response envelope for `GET /bindings/targets`. */
export const SlackChannelBindingTargetsOutSchema = z.object({
  targets: z.array(SlackChannelBindingTargetOptionSchema),
});

/** Request body for `PUT /bindings`. */
export const SlackChannelBindingUpsertBodySchema = z
  .object({
    integrationId: z.string().min(1).optional(),
    teamId: z.string().min(1).max(64).optional(),
    channelId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[A-Za-z0-9_-]+$/, 'Enter a valid Slack channel ID.'),
    channelName: z.string().trim().min(1).max(120),
    targetKind: SlackBindingTargetKindSchema,
    targetId: z.string().min(1),
    broadcastMode: SlackBroadcastModeSchema.default('contextual'),
    canvasEnabled: z.boolean().default(false),
  })
  .strict();

/** Validated request payload for upserting a channel binding. */
export type SlackChannelBindingUpsertBody = z.infer<typeof SlackChannelBindingUpsertBodySchema>;

/** Response envelope for `DELETE /bindings/:channelId`. */
export const SlackChannelBindingDeleteOutSchema = z.object({
  deleted: z.boolean(),
  channelId: z.string(),
  teamId: z.string(),
});

/** Response payload for deleting a channel binding. */
export type SlackChannelBindingDeleteOut = z.infer<typeof SlackChannelBindingDeleteOutSchema>;

/** Input accepted by `upsertChannelBinding`. */
export interface UpsertChannelBindingInput {
  readonly organizationId: string;
  readonly integrationId?: string | undefined;
  readonly teamId?: string | undefined;
  readonly channelId: string;
  readonly channelName: string;
  readonly targetKind: SlackBindingTargetKind;
  readonly targetId: string;
  readonly broadcastMode?: SlackBroadcastMode | undefined;
  readonly canvasEnabled?: boolean | undefined;
  readonly createdBy?: string | null | undefined;
}

/** Result returned by `listChannelBindingsWithMeta`. */
export interface ChannelBindingListResult {
  readonly bindings: SlackChannelBindingView[];
  readonly hasPaidCanvasPlan: boolean;
  readonly teamId: string | null;
}

/** Target resolution result proving existence and org ownership. */
export interface ResolvedBindingTarget {
  readonly kind: SlackBindingTargetKind;
  readonly id: string;
  readonly name: string;
  readonly label: string;
}
