import type { McpRegistrar } from '../../src/mcp/catalog';
import type { GetPromptResult } from '@modelcontextprotocol/sdk/types.js';
import { describe, expect, it } from 'vitest';

import type { McpContext } from '../../src/mcp/auth';
import { registerPrompts } from '../../src/mcp/prompts';

type PromptHandler = (args?: Record<string, string>) => GetPromptResult;

function collectPrompts(ctx: McpContext): Map<string, PromptHandler> {
  const prompts = new Map<string, PromptHandler>();
  const server = {
    registerPrompt: (name: string, _config: unknown, cb: PromptHandler) => {
      prompts.set(name, cb);
    },
  } as unknown as McpRegistrar;
  registerPrompts(server, ctx);
  return prompts;
}

const CTX = {
  principal: { kind: 'user', userId: 'u1', userName: 'Ada', userEmail: 'ada@example.test' },
  scopes: ['work:read', 'work:write'],
  clientId: null,
  clientName: null,
} as McpContext;

describe('MCP proactive prompts', () => {
  it('guides agents through queue, graph, directive, and retrospective tools', () => {
    const prompts = collectPrompts(CTX);

    const sys = prompts.get('docket_system')?.().messages[0]?.content as { text: string };
    for (const token of [
      'docket://hub/today',
      'docket://hub/inbox',
      'docket://hub/directive',
      'next_work',
      'submit_work',
      'view_work_graph',
      'retrospect',
    ]) {
      expect(sys.text).toContain(token);
    }

    const brief = prompts.get('task_brief')?.({ org: 'org_1', task_id: 'task_1' }).messages[0]
      ?.content as { text: string };
    expect(brief.text).toContain('view_work_graph');
    expect(brief.text).toContain('submit_work');

    const standup = prompts.get('standup')?.({ org: 'org_1' }).messages[0]?.content as {
      text: string;
    };
    expect(standup.text).toContain('docket://hub/today');
    expect(standup.text).toContain('docket://hub/directive');
    expect(standup.text).toContain('retrospect');
  });
});
