/**
 * `@docket/api` — `plans`: list and archive the caller's personal planning drafts.
 *
 * @remarks
 * Kept as one action-discriminated tool matching `milestones` and `people` so the toolbox stays
 * compact. Registered at `work:read`; `archive` enforces `work:write` inside the handler.
 */
import { planCounts } from '@docket/work/plan-draft';
import { z } from 'zod';

import { NotFoundError } from '../error';
import { archivePlan, listOwnedPlans, planHref } from '../lib/plan-draft/store';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { webUrl } from './entity-href';
import { jsonResult, runTool } from './result';
import { requireScope } from './scope';

const PlanCountsSchema = z.object({
  initiatives: z.number().int(),
  programs: z.number().int(),
  milestones: z.number().int(),
  projects: z.number().int(),
  tasks: z.number().int(),
  draft: z.number().int(),
});

const PlanSummarySchema = z.object({
  planId: z.string(),
  orgId: z.string(),
  title: z.string(),
  status: z.string(),
  revision: z.number().int(),
  rootInitiativeId: z.string().nullable(),
  counts: PlanCountsSchema,
  href: z.string(),
  updatedAt: z.string(),
});

function ownerOf(ctx: McpContext): string {
  if (ctx.principal.kind !== 'user') throw new NotFoundError('Plan not found');
  return ctx.principal.userId;
}

/** Register `plans` on `server`. */
export function registerPlansTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'plans',
    {
      title: 'List or archive plans',
      description: 'List active personal plans or archive one by id (requires work:write).',
      inputSchema: {
        action: z.enum(['list', 'archive']),
        planId: z.string().min(1).optional().describe('Required for archive.'),
      },
      outputSchema: {
        plans: z.array(PlanSummarySchema).optional(),
        archived: PlanSummarySchema.optional(),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: true,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        const ownerUserId = ownerOf(ctx);
        if (input.action === 'list') {
          requireScope(ctx.scopes, 'work:read');
          const rows = await listOwnedPlans(ownerUserId);
          return jsonResult({
            plans: rows.map((row) => ({
              planId: row.id,
              orgId: row.organizationId,
              title: row.title,
              status: row.status,
              revision: row.revision,
              rootInitiativeId: row.rootInitiativeId,
              counts: planCounts(row.document),
              href: webUrl(planHref(row)),
              updatedAt: row.updatedAt.toISOString(),
            })),
          });
        }
        requireScope(ctx.scopes, 'work:write');
        if (!input.planId) throw new NotFoundError('Plan not found');
        const row = await archivePlan(ownerUserId, input.planId);
        return jsonResult({
          archived: {
            planId: row.id,
            orgId: row.organizationId,
            title: row.title,
            status: row.status,
            revision: row.revision,
            rootInitiativeId: row.rootInitiativeId,
            counts: planCounts(row.document),
            href: webUrl(planHref(row)),
            updatedAt: row.updatedAt.toISOString(),
          },
        });
      }),
  );
}
