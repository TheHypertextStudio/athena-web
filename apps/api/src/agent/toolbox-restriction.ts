/** Narrow a toolbox for a session that Docket started for one purpose. */
import { agentSession, db } from '@docket/db';
import { eq } from 'drizzle-orm';

import { CapabilityError } from '../error';
import { isContextGathering, isOwnReadTool } from './context-gathering-policy';
import { isEventSuggestion, isSuggestionTool } from './event-suggestion-policy';
import { isTemplateTailoring } from './template-tailoring-policy';
import type { Toolbox, ToolboxExecutor } from './toolbox';

/**
 * What a restricted session may use: only `define_template`, only Docket's own reads, or those
 * reads plus the tool that proposes tasks.
 */
export type ToolboxRestriction = 'template_only' | 'read_only' | 'suggest_tasks';

/** The restriction a stored session carries, or null for an ordinary one. */
function restrictionOf(session: typeof agentSession.$inferSelect): ToolboxRestriction | null {
  if (isTemplateTailoring(session)) return 'template_only';
  if (isContextGathering(session)) return 'read_only';
  return isEventSuggestion(session) ? 'suggest_tasks' : null;
}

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
  const restriction = restrictionOf(session);
  if (!restriction) return null;
  if (
    executor.kind !== 'athena' ||
    session.executorKind !== 'athena' ||
    session.ownerUserId !== executor.ownerUserId
  )
    throw new CapabilityError();
  return restriction;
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
  const permitted = restriction === 'suggest_tasks' ? isSuggestionTool : isOwnReadTool;
  return {
    ...toolbox,
    tools: toolbox.tools.filter((tool) => permitted(toolbox, tool.name)),
    callTool: (name, input) =>
      permitted(toolbox, name)
        ? toolbox.callTool(name, input)
        : Promise.resolve({ content: 'This session may not use that tool.', isError: true }),
  };
}
