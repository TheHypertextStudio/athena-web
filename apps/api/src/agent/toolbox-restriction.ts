/** Narrow a toolbox for a session that Docket started for one purpose. */
import { agentSession, db } from '@docket/db';
import { eq } from 'drizzle-orm';

import { CapabilityError } from '../error';
import { isContextGathering, isOwnReadTool } from './context-gathering-policy';
import { isTemplateTailoring } from './template-tailoring-policy';
import type { Toolbox, ToolboxExecutor } from './toolbox';

/** What a restricted session may use: only `define_template`, or only Docket's own reads. */
export type ToolboxRestriction = 'template_only' | 'read_only';

/**
 * How a stored session limits its toolbox, checked against the toolbox's own owner.
 *
 * @param executor - Who the toolbox is opened for.
 * @param sessionId - The hosting session, when there is one.
 * @returns the restriction, or null for an ordinary session.
 * @throws {CapabilityError} When someone else's restricted session is named.
 */
export async function sessionToolboxRestriction(
  executor: ToolboxExecutor,
  sessionId: string | null,
): Promise<ToolboxRestriction | null> {
  if (!sessionId) return null;
  const [session] = await db.select().from(agentSession).where(eq(agentSession.id, sessionId));
  if (!session) return null;
  const tailoring = isTemplateTailoring(session);
  if (!tailoring && !isContextGathering(session)) return null;
  if (
    executor.kind !== 'athena' ||
    session.executorKind !== 'athena' ||
    session.ownerUserId !== executor.ownerUserId
  )
    throw new CapabilityError();
  return tailoring ? 'template_only' : 'read_only';
}

/**
 * Offer only the permitted tools and refuse every other call.
 *
 * @remarks
 * A `template_only` session never calls anything: its one tool is recorded as a proposal for the
 * person to review.
 */
export function restrictToolbox(toolbox: Toolbox, restriction: ToolboxRestriction): Toolbox {
  if (restriction === 'template_only') {
    return {
      ...toolbox,
      tools: toolbox.tools.filter((tool) => tool.name === 'define_template'),
      callTool: () =>
        Promise.resolve({
          content: 'This session may only propose templates for review.',
          isError: true,
        }),
    };
  }
  return {
    ...toolbox,
    tools: toolbox.tools.filter((tool) => isOwnReadTool(toolbox, tool.name)),
    callTool: (name, input) =>
      isOwnReadTool(toolbox, name)
        ? toolbox.callTool(name, input)
        : Promise.resolve({ content: 'This session may only read.', isError: true }),
  };
}
