/**
 * Shared Slack channel binding contracts, query keys, and typed HTTP helpers.
 */
import { z } from 'zod';

import { surfaceHeaders } from '@/lib/provenance/surface';
import { apiQueryOptions, STALE, type RpcResponse, unwrap } from '@/lib/query';

/** Closed enum of Docket work-object kinds eligible for channel binding. */
export const BindingTargetKindSchema = z.enum(['project', 'initiative', 'program', 'team']);

/** Docket work-object kind eligible for channel binding. */
export type BindingTargetKind = z.infer<typeof BindingTargetKindSchema>;

/** Closed enum of per-channel Anchor Card broadcast modes. */
export const BindingBroadcastModeSchema = z.enum([
  'contextual',
  'always_broadcast',
  'always_thread',
]);

/** Per-channel Anchor Card broadcast mode. */
export type BindingBroadcastMode = z.infer<typeof BindingBroadcastModeSchema>;

/** Serialized binding record returned by `GET /bindings` and `PUT /bindings`. */
export const BindingViewSchema = z.object({
  id: z.string(),
  organizationId: z.string(),
  integrationId: z.string(),
  teamId: z.string(),
  channelId: z.string(),
  channelName: z.string(),
  targetKind: BindingTargetKindSchema,
  targetId: z.string(),
  targetName: z.string(),
  targetLabel: z.string(),
  broadcastMode: BindingBroadcastModeSchema,
  canvasEnabled: z.boolean(),
  canvasId: z.string().nullable(),
  createdBy: z.string().nullable(),
  createdAt: z.string(),
  updatedAt: z.string(),
});

/** Serialized channel binding view. */
export type BindingView = z.infer<typeof BindingViewSchema>;

/** Response envelope for `GET /bindings`. */
export const BindingsListOutSchema = z.object({
  bindings: z.array(BindingViewSchema),
  hasPaidCanvasPlan: z.boolean(),
  teamId: z.string().nullable(),
});

/** One bindable Docket work object returned to Settings pickers. */
export const BindingTargetOptionSchema = z.object({
  kind: BindingTargetKindSchema,
  id: z.string(),
  name: z.string(),
  label: z.string(),
});

/** One bindable target option. */
export type BindingTargetOption = z.infer<typeof BindingTargetOptionSchema>;

/** Response envelope for `GET /bindings/targets`. */
export const BindingTargetsOutSchema = z.object({
  targets: z.array(BindingTargetOptionSchema),
});

const DeleteOutSchema = z.object({
  deleted: z.boolean(),
  channelId: z.string(),
  teamId: z.string(),
});

const SyncOutSchema = z.object({
  status: z.enum(['created', 'updated', 'skipped']),
  canvasId: z.string().nullable(),
  reason: z.enum(['canvas_disabled', 'target_unavailable']).nullable(),
  syncedAt: z.string(),
});

/** Request body sent to `PUT /bindings`. */
export interface UpsertBindingPayload {
  readonly teamId?: string;
  readonly channelId: string;
  readonly channelName: string;
  readonly targetKind: BindingTargetKind;
  readonly targetId: string;
  readonly broadcastMode: BindingBroadcastMode;
  readonly canvasEnabled: boolean;
}

/** Variables identifying one bound channel for delete and Canvas sync actions. */
export interface ChannelActionVars {
  readonly channelId: string;
  readonly teamId: string;
}

/** One option shown in the broadcast-mode selector. */
export interface BroadcastModeOption {
  readonly value: BindingBroadcastMode;
  readonly label: string;
}

/** Canonical broadcast mode labels matching Section 4.1 and 5.3 of the design brief. */
export const BROADCAST_MODE_OPTIONS: readonly BroadcastModeOption[] = [
  { value: 'contextual', label: 'Contextual (default)' },
  { value: 'always_broadcast', label: 'Always broadcast' },
  { value: 'always_thread', label: 'Always thread' },
];

/** Default singular labels per target kind before org vocabulary overrides apply. */
export const TARGET_KIND_LABELS: Readonly<Record<BindingTargetKind, string>> = {
  project: 'Project',
  initiative: 'Initiative',
  program: 'Program',
  team: 'Team',
};

/** Ordered list of bindable work-object kinds. */
export const TARGET_KINDS: readonly BindingTargetKind[] = [
  'project',
  'initiative',
  'program',
  'team',
];

/** Query keys for Slack channel bindings and bindable target lists. */
export const slackBindingQueryKeys = {
  list: (orgId: string) => ['org', orgId, 'integrations', 'slack', 'bindings'] as const,
  targets: (orgId: string) => ['org', orgId, 'integrations', 'slack', 'binding-targets'] as const,
};

async function bindingRequest<T>(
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

/** Query definition for `GET /v1/orgs/:orgId/integrations/slack/bindings`. */
export function listBindingsQuery(orgId: string) {
  return apiQueryOptions(
    slackBindingQueryKeys.list(orgId),
    () => bindingRequest(`/v1/orgs/${orgId}/integrations/slack/bindings`, BindingsListOutSchema),
    'Could not load Slack channel bindings.',
    { staleTime: STALE.standard },
  );
}

/** Query definition for `GET /v1/orgs/:orgId/integrations/slack/bindings/targets`. */
export function listTargetsQuery(orgId: string) {
  return apiQueryOptions(
    slackBindingQueryKeys.targets(orgId),
    () =>
      bindingRequest(
        `/v1/orgs/${orgId}/integrations/slack/bindings/targets`,
        BindingTargetsOutSchema,
      ),
    'Could not load bindable work objects.',
    { staleTime: STALE.standard },
  );
}

/** Send `PUT /v1/orgs/:orgId/integrations/slack/bindings/:channelId`. */
export async function putBinding(orgId: string, body: UpsertBindingPayload): Promise<BindingView> {
  return unwrap(
    () =>
      bindingRequest(
        `/v1/orgs/${orgId}/integrations/slack/bindings/${encodeURIComponent(body.channelId)}`,
        BindingViewSchema,
        {
          method: 'PUT',
          body: JSON.stringify(body),
        },
      ),
    'Could not save the Slack channel binding.',
  );
}

/** Send `DELETE /v1/orgs/:orgId/integrations/slack/bindings/:channelId`. */
export async function removeBinding(orgId: string, vars: ChannelActionVars): Promise<void> {
  const query = new URLSearchParams({ teamId: vars.teamId }).toString();
  await unwrap(
    () =>
      bindingRequest(
        `/v1/orgs/${orgId}/integrations/slack/bindings/${encodeURIComponent(vars.channelId)}?${query}`,
        DeleteOutSchema,
        { method: 'DELETE' },
      ),
    'Could not remove the Slack channel binding.',
  );
}

/** Send `POST /v1/orgs/:orgId/integrations/slack/bindings/:channelId/sync-canvas`. */
export async function triggerCanvasSync(orgId: string, vars: ChannelActionVars): Promise<void> {
  const query = new URLSearchParams({ teamId: vars.teamId }).toString();
  await unwrap(
    () =>
      bindingRequest(
        `/v1/orgs/${orgId}/integrations/slack/bindings/${encodeURIComponent(vars.channelId)}/sync-canvas?${query}`,
        SyncOutSchema,
        { method: 'POST' },
      ),
    'Could not sync the channel Canvas.',
  );
}
