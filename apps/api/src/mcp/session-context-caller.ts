/** Which reader of session context an MCP caller acts as. */
import type { ContextCaller } from '../services/session-context/access';
import type { McpContext } from './auth';

/** The context reader an MCP caller acts as. */
export function mcpContextCaller(ctx: McpContext): ContextCaller {
  const { principal } = ctx;
  return principal.kind === 'user'
    ? { kind: 'user', userId: principal.userId }
    : { kind: 'agent', actorId: principal.agentActorId, orgId: principal.orgId };
}
