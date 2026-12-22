/** A session asked to gather context for someone's decision may read Docket and change nothing. */
import type { agentSession } from '@docket/db';

import { CapabilityError } from '../error';
import { classifyTool } from './approval-policy';
import type { Toolbox } from './toolbox';

/** Server-owned `externalRunRef` namespace for sessions that gather context. */
export const CONTEXT_GATHERING_PREFIX = 'context-request:';

/** Identify a stored context-gathering session. */
export function isContextGathering(
  session: Pick<typeof agentSession.$inferSelect, 'externalRunRef'>,
): boolean {
  return session.externalRunRef?.startsWith(CONTEXT_GATHERING_PREFIX) === true;
}

/**
 * Whether a tool is one of Docket's own reads. Connected servers are never included, because a
 * server's claim that its tool only reads is not evidence that it does.
 */
export function isOwnReadTool(
  toolbox: Pick<Toolbox, 'annotations' | 'annotationSource'>,
  name: string,
): boolean {
  return classifyTool(toolbox.annotations(name), toolbox.annotationSource(name)).readOnly;
}

/** Reject anything but a read before a context-gathering session records an action. */
export function requireContextGatheringTool(
  session: Pick<typeof agentSession.$inferSelect, 'externalRunRef'>,
  toolbox: Pick<Toolbox, 'annotations' | 'annotationSource'>,
  name: string,
): void {
  if (isContextGathering(session) && !isOwnReadTool(toolbox, name)) throw new CapabilityError();
}
