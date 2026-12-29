/**
 * `@docket/api` — HTTP route tests for Slack channel bindings and Canvas sync endpoints.
 */
import { Hono } from 'hono';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { ActorCtx, AppEnv } from '../../src/context';
import { onError } from '../../src/error';
import type * as CanvasModule from '../../src/services/slack/canvas';
import type * as ChannelBindingsModule from '../../src/services/slack/channel-bindings';
import type { SlackChannelBindingView } from '../../src/services/slack/channel-bindings';

interface TargetsResponse {
  readonly targets: readonly unknown[];
}

const bindingMocks = vi.hoisted(() => ({
  listChannelBindingsWithMeta: vi.fn(),
  listBindableTargets: vi.fn(),
  upsertChannelBinding: vi.fn(),
  resolveBindingTeamId: vi.fn(),
  deleteChannelBinding: vi.fn(),
}));

const canvasMocks = vi.hoisted(() => ({
  syncChannelCanvas: vi.fn(),
}));

vi.mock('../../src/product-capability', () => ({
  assertSharedWorkWritable: vi.fn().mockResolvedValue(undefined),
}));

vi.mock('../../src/services/slack/channel-bindings', async (importOriginal) => {
  const actual = await importOriginal<typeof ChannelBindingsModule>();
  return { ...actual, ...bindingMocks };
});

vi.mock('../../src/services/slack/canvas', async (importOriginal) => {
  const actual = await importOriginal<typeof CanvasModule>();
  return { ...actual, ...canvasMocks };
});

import { slackChannelBindingRoutes } from '../../src/routes/slack-channel-bindings';

const BINDING_VIEW: SlackChannelBindingView = {
  id: 'bind-1',
  organizationId: 'org-1',
  integrationId: 'int-1',
  teamId: 'T123',
  channelId: 'C123',
  channelName: 'launch',
  targetKind: 'project',
  targetId: 'proj-1',
  targetName: 'Launch',
  targetLabel: 'Project · Launch',
  broadcastMode: 'contextual',
  canvasEnabled: false,
  canvasId: null,
  createdBy: 'actor-1',
  createdAt: '2026-12-29T18:00:00.000Z',
  updatedAt: '2026-12-29T18:00:00.000Z',
};

function mountApp(capabilities: readonly string[] = ['manage', 'view']): Hono<AppEnv> {
  const app = new Hono<AppEnv>();
  app.use('*', async (c, next) => {
    const actorCtx: ActorCtx = {
      orgId: 'org-1',
      actorId: 'actor-1',
      roleId: 'role-1',
      capabilities,
    };
    c.set('actorCtx', actorCtx);
    await next();
  });
  app.route('/:orgId/integrations/slack', slackChannelBindingRoutes);
  app.onError(onError);
  return app;
}

function jsonRequest(method: string, body: unknown): RequestInit {
  return {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  };
}

beforeEach(() => {
  vi.clearAllMocks();
});

describe('slackChannelBindingRoutes', () => {
  it('lists bindings and bindable targets', async () => {
    bindingMocks.listChannelBindingsWithMeta.mockResolvedValue({
      bindings: [BINDING_VIEW],
      hasPaidCanvasPlan: true,
      teamId: 'T123',
    });
    bindingMocks.listBindableTargets.mockResolvedValue([
      { kind: 'project', id: 'proj-1', name: 'Launch', label: 'Project · Launch' },
    ]);
    const app = mountApp();

    const listRes = await app.request('/org-1/integrations/slack/bindings');
    expect(listRes.status).toBe(200);
    expect(await listRes.json()).toMatchObject({ hasPaidCanvasPlan: true, teamId: 'T123' });

    const targetsRes = await app.request('/org-1/integrations/slack/bindings/targets');
    expect(targetsRes.status).toBe(200);
    expect(((await targetsRes.json()) as TargetsResponse).targets).toHaveLength(1);
  });

  it('upserts a binding on PUT and enforces manage capability', async () => {
    bindingMocks.upsertChannelBinding.mockResolvedValue(BINDING_VIEW);
    const body = {
      integrationId: 'int-1',
      teamId: 'T123',
      channelId: 'C123',
      channelName: 'launch',
      targetKind: 'project',
      targetId: 'proj-1',
      broadcastMode: 'contextual',
      canvasEnabled: false,
    };

    const allowed = await mountApp(['manage']).request(
      '/org-1/integrations/slack/bindings/C123',
      jsonRequest('PUT', body),
    );
    expect(allowed.status).toBe(200);
    expect(bindingMocks.upsertChannelBinding).toHaveBeenCalledWith({
      organizationId: 'org-1',
      integrationId: 'int-1',
      teamId: 'T123',
      channelId: 'C123',
      channelName: 'launch',
      targetKind: 'project',
      targetId: 'proj-1',
      broadcastMode: 'contextual',
      canvasEnabled: false,
      createdBy: 'actor-1',
    });

    const forbidden = await mountApp(['view']).request(
      '/org-1/integrations/slack/bindings/C123',
      jsonRequest('PUT', body),
    );
    expect(forbidden.status).toBe(403);
  });

  it('handles DELETE 404 when teamId or binding is missing and 200 when deleted', async () => {
    const app = mountApp();

    bindingMocks.resolveBindingTeamId.mockResolvedValueOnce(null);
    expect(
      (await app.request('/org-1/integrations/slack/bindings/C123', { method: 'DELETE' })).status,
    ).toBe(404);

    bindingMocks.resolveBindingTeamId.mockResolvedValueOnce('T123');
    bindingMocks.deleteChannelBinding.mockResolvedValueOnce(false);
    expect(
      (
        await app.request('/org-1/integrations/slack/bindings/C123?teamId=T123', {
          method: 'DELETE',
        })
      ).status,
    ).toBe(404);

    bindingMocks.resolveBindingTeamId.mockResolvedValueOnce('T123');
    bindingMocks.deleteChannelBinding.mockResolvedValueOnce(true);
    const okRes = await app.request('/org-1/integrations/slack/bindings/C123?teamId=T123', {
      method: 'DELETE',
    });
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({ deleted: true, channelId: 'C123', teamId: 'T123' });
  });

  it('handles POST sync-canvas 404 when teamId is missing and 200 on sync', async () => {
    const app = mountApp();

    bindingMocks.resolveBindingTeamId.mockResolvedValueOnce(null);
    expect(
      (
        await app.request('/org-1/integrations/slack/bindings/C123/sync-canvas', {
          method: 'POST',
        })
      ).status,
    ).toBe(404);

    bindingMocks.resolveBindingTeamId.mockResolvedValueOnce('T123');
    canvasMocks.syncChannelCanvas.mockResolvedValueOnce({
      status: 'updated',
      canvasId: 'F123',
      reason: null,
      syncedAt: '2026-12-29T18:00:00.000Z',
      markdown: '# Launch',
    });
    const okRes = await app.request(
      '/org-1/integrations/slack/bindings/C123/sync-canvas?teamId=T123',
      {
        method: 'POST',
      },
    );
    expect(okRes.status).toBe(200);
    expect(await okRes.json()).toEqual({
      status: 'updated',
      canvasId: 'F123',
      reason: null,
      syncedAt: '2026-12-29T18:00:00.000Z',
    });
  });
});
