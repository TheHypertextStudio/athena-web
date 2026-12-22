/** The persisted session, never model prose, restricts a tailored suggestion to review only. */
import type { agentSession } from '@docket/db';
import { CapabilityError } from '../error';

/** Stable server-owned namespace for durable context fingerprints. */
export const TEMPLATE_TAILORING_PREFIX = 'template-tailor:';
/** Identify an actual stored restricted generation row. */
export function isTemplateTailoring(
  session: Pick<typeof agentSession.$inferSelect, 'externalRunRef'>,
): boolean {
  return session.externalRunRef?.startsWith(TEMPLATE_TAILORING_PREFIX) === true;
}
/** Reject hallucinated or cross-workspace tools before recording any action. */
export function requireTailoringTool(
  session: typeof agentSession.$inferSelect,
  name: string,
  input: unknown,
): void {
  if (!isTemplateTailoring(session)) return;
  if (
    name !== 'define_template' ||
    !input ||
    typeof input !== 'object' ||
    !('orgId' in input) ||
    input.orgId !== session.contextOrganizationId
  )
    throw new CapabilityError();
}

/** Tailoring always waits for human review, independently of the personal autonomy preference. */
export function mayExecuteTemplateAutomatically(
  session: typeof agentSession.$inferSelect,
  decision: string,
): boolean {
  return !isTemplateTailoring(session) && decision === 'execute';
}
