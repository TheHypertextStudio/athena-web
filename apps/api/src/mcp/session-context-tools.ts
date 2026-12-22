/**
 * `@docket/api` — context for work an outside agent holds from the queue.
 *
 * @remarks
 * Only a connected client holds claims, so the tool is offered only to one. Athena reads the
 * context of her own sessions in her prompt.
 */
import {
  SessionContextContent,
  SessionContextItemOut,
} from '@docket/athena/session-context-contract';
import { ResourceTemplate } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { ReadResourceResult } from '@modelcontextprotocol/sdk/types.js';

import { NotFoundError } from '../error';
import { liveClaimId } from '../services/session-context/claimed';
import { addContextContent, readContextFile } from '../services/session-context/items';
import type { McpContext } from './auth';
import type { McpRegistrar } from './catalog';
import { jsonResult, runTool, scopedActor } from './result';
import { RESOURCE_READ_SCOPE, requireScope } from './scope';
import { mcpContextCaller } from './session-context-caller';
import { orgIdParam } from './tools-shared';
import { mcpClaimant } from './work-queue-tools';

/** Register `attach_session_context` for a connected client. */
export function registerSessionContextTool(server: McpRegistrar, ctx: McpContext): void {
  if (!ctx.clientId) return;
  server.registerTool(
    'attach_session_context',
    {
      title: 'Add context to claimed work',
      description:
        'Add a note or link to the task you hold from next_work. Everyone on this work can read it, and next_work returns it. It is deleted when the claim closes, so put results in submit_work.',
      inputSchema: {
        orgId: orgIdParam,
        content: SessionContextContent.describe('Pasted text, or a web link.'),
      },
      outputSchema: SessionContextItemOut.shape,
      annotations: {
        readOnlyHint: false,
        destructiveHint: false,
        idempotentHint: false,
        openWorldHint: false,
      },
    },
    (input) =>
      runTool(async () => {
        const actor = await scopedActor(ctx, input.orgId, 'work:write');
        const id = await liveClaimId(mcpClaimant(ctx, actor));
        return jsonResult(
          await addContextContent(mcpContextCaller(ctx), { kind: 'claim', id }, input.content),
        );
      }),
  );
}

/** Register the bytes of a context file at `docket://session-context/{itemId}`. */
export function registerSessionContextResource(server: McpRegistrar, ctx: McpContext): void {
  server.registerResource(
    'session-context-file',
    new ResourceTemplate('docket://session-context/{itemId}', { list: undefined }),
    {
      title: 'Context file',
      description:
        'Read a file someone added to running work, by the item id next_work returned. Gone once the work ends.',
    },
    async (uri, variables): Promise<ReadResourceResult> => {
      requireScope(ctx.scopes, RESOURCE_READ_SCOPE);
      const itemId = variables['itemId'];
      if (typeof itemId !== 'string' || itemId === '') throw new NotFoundError();
      const file = await readContextFile(mcpContextCaller(ctx), itemId);
      return {
        contents: [
          {
            uri: uri.href,
            mimeType: file.mimeType,
            blob: Buffer.from(file.bytes).toString('base64'),
          },
        ],
      };
    },
  );
}
