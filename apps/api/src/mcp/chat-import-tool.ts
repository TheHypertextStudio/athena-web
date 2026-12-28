/**
 * `@docket/api` — the `import_work` tool: Import from chat for MCP hosts.
 *
 * @remarks
 * Ada, Athena and other hosts can hand Docket a conversation's outcome in the same
 * `docket-import/1` format the copy-paste export prompt asks chatbots for. The tool only drafts: it
 * returns a plan the person reviews and commits on the planning canvas (or with `plan_commit`).
 */
import { z } from 'zod';

import { getContainer } from '../container';
import { NotFoundError } from '../error';
import { importFromChat } from '../services/chat-import';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { webUrl } from './entity-href';
import { jsonResult, runTool, scopedActor } from './result';
import { orgIdParam } from './tools-shared';

/** Register `import_work` on `server`. */
export function registerChatImportTool(server: McpRegistrar, ctx: McpContext): void {
  server.registerTool(
    'import_work',
    {
      title: 'Import work from a conversation',
      // Local models read only the first paragraph, so the block format sits after the break.
      description:
        'Draft tasks and projects from a conversation into a plan to review; plan_commit creates them.\n\nPass a Markdown answer ending in a fenced ```docket-import block (format docket-import/1: items with id, kind task|project, title, optional description, parent, due YYYY-MM-DD, estimateMinutes, labels, dependsOn, plus optional title and context). A block that breaks a rule is repaired; see toCheck. Without a block, Athena drafts one task from the text. Returns the plan id and canvas link.',
      inputSchema: {
        orgId: orgIdParam,
        text: z.string().min(1).max(200_000).describe('The conversation outcome to import.'),
      },
      outputSchema: {
        planId: z.string().describe('Pass to plan_read or plan_commit.'),
        href: z.string().describe('The planning canvas where the draft waits for review.'),
        source: z.enum(['block', 'prose']),
        items: z.number().int(),
        toCheck: z
          .number()
          .int()
          .describe('Items Docket repaired; plan_read shows each one’s checks.'),
      },
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        if (ctx.principal.kind !== 'user') throw new NotFoundError('Plan not found');
        await scopedActor(ctx, input.orgId, 'work:write');
        const result = await importFromChat({
          ownerUserId: ctx.principal.userId,
          organizationId: input.orgId,
          text: input.text,
          synthesizer: getContainer().taskSynthesizer,
        });
        return jsonResult({ ...result, href: webUrl(result.href) });
      }),
  );
}
