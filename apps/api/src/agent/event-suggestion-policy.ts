/** A session that suggests tasks for a calendar event may read Docket and propose tasks, only that. */
import type { agentSession } from '@docket/db';

import { CapabilityError } from '../error';
import type { ToolDecision } from './approval-policy';
import { isOwnReadTool } from './context-gathering-policy';
import type { Toolbox } from './toolbox';

/** Server-owned `externalRunRef` namespace for sessions that suggest tasks for an event. */
export const EVENT_SUGGESTION_PREFIX = 'event-tasks:';

/** The one tool a suggestion is written with. It creates tasks and never overwrites one. */
const SUGGESTION_TOOL = 'organize';

/** Identify a stored event-suggestion session. */
export function isEventSuggestion(
  session: Pick<typeof agentSession.$inferSelect, 'externalRunRef'>,
): boolean {
  return session.externalRunRef?.startsWith(EVENT_SUGGESTION_PREFIX) === true;
}

/** Whether a tool belongs in an event-suggestion session: one of Docket's own reads, or the plan. */
export function isSuggestionTool(
  toolbox: Pick<Toolbox, 'annotations' | 'annotationSource'>,
  name: string,
): boolean {
  return name === SUGGESTION_TOOL || isOwnReadTool(toolbox, name);
}

/** Whether a planned item is a task that names its template or says why it has none. */
function isPlannedTask(item: unknown): boolean {
  if (typeof item !== 'object' || item === null || !('kind' in item)) return false;
  const decided = 'withoutTemplateReason' in item || 'workTypeId' in item;
  return item.kind === 'task' && decided;
}

/**
 * Whether a plan stays in the event's workspace and holds nothing but complete tasks.
 *
 * @remarks
 * A plan missing a template decision would be refused only after the person approved it, so it
 * never reaches them.
 */
function plansOnlyTasks(input: unknown, organizationId: string | null): boolean {
  if (!input || typeof input !== 'object' || !('orgId' in input) || !('items' in input)) {
    return false;
  }
  const items: unknown = input.items;
  return input.orgId === organizationId && Array.isArray(items) && items.every(isPlannedTask);
}

/** One tool call Athena asked for. */
interface RequestedCall {
  readonly name: string;
  readonly input: unknown;
}

/** Reject any other call before an event-suggestion session records an action. */
export function requireSuggestionTool(
  session: Pick<typeof agentSession.$inferSelect, 'externalRunRef' | 'contextOrganizationId'>,
  toolbox: Pick<Toolbox, 'annotations' | 'annotationSource'>,
  use: RequestedCall,
): void {
  if (!isEventSuggestion(session)) return;
  const allowed =
    use.name === SUGGESTION_TOOL
      ? plansOnlyTasks(use.input, session.contextOrganizationId)
      : isSuggestionTool(toolbox, use.name);
  if (!allowed) throw new CapabilityError();
}

/**
 * Suggested tasks always wait for the person, whatever they let Athena do elsewhere, because
 * nobody asked for these and the event that prompted them may have been written by someone else.
 */
export function suggestionDecision(
  session: Pick<typeof agentSession.$inferSelect, 'externalRunRef'>,
  name: string,
  decision: ToolDecision,
): ToolDecision {
  return isEventSuggestion(session) && name === SUGGESTION_TOOL ? 'propose' : decision;
}
