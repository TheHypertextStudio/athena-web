/** Read-only provider discovery and local review drafts; no activation route is exposed. */
import { Hono } from 'hono';
import { z } from 'zod';
import {
  NotionAdoptionManifest,
  NotionWorkspacePolicy,
  NotionWorkspaceSnapshot,
} from '@docket/connections/notion/workspace/contract';

import type { AppEnv } from '../context';
import { apiDoc } from '../lib/openapi-route';
import { ok } from '../lib/ok';
import { zJson, zParam } from '../lib/validate';
import { capabilityGuard } from '../permissions/capability-guard';
import { discoverWorkspace } from '../services/notion-workspace/discovery';
import {
  readNotionAdoptionReview,
  reviewNotionAdoption,
} from '../services/notion-workspace/review';

const params = z.object({ id: z.string().min(1) });

/** Manager-only adoption review, mounted within an existing Notion connection. */
export const notionWorkspaceApp = new Hono<AppEnv>()
  .get(
    '/adoption-preview',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Read the current source-adoption review',
      capability: 'manage',
      response: NotionAdoptionManifest,
      description:
        'Returns the saved proposal and its current revision after checking manager access. Does not contact or mutate Notion or activate a writer.',
    }),
    zParam(params),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      return ok(
        c,
        NotionAdoptionManifest,
        await readNotionAdoptionReview({
          organizationId: orgId,
          integrationId: c.req.valid('param').id,
          actorId,
        }),
      );
    },
  )
  .get(
    '/discovery',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Discover existing Notion sources without changing them',
      capability: 'manage',
      response: NotionWorkspaceSnapshot,
      description:
        'Reads the selected Notion workspace and existing Docket provenance. Returns bounded source/schema/title metadata and explicit completeness. Does not provision content, update schemas or enable synchronization.',
    }),
    zParam(params),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      return ok(
        c,
        NotionWorkspaceSnapshot,
        await discoverWorkspace({ organizationId: orgId, integrationId: id, actorId }),
      );
    },
  )
  .post(
    '/adoption-preview',
    capabilityGuard('manage'),
    apiDoc({
      tag: 'Integrations',
      summary: 'Save a source-adoption proposal for review',
      capability: 'manage',
      response: NotionAdoptionManifest,
      description:
        'Discovers sources and stores the source choices as a local review draft. Activation remains disabled; no Notion content or existing sync ownership is changed.',
    }),
    zParam(params),
    zJson(NotionWorkspacePolicy),
    async (c) => {
      const { orgId, actorId } = c.get('actorCtx');
      const { id } = c.req.valid('param');
      return ok(
        c,
        NotionAdoptionManifest,
        await reviewNotionAdoption(
          { organizationId: orgId, integrationId: id, actorId },
          c.req.valid('json'),
        ),
      );
    },
  );
