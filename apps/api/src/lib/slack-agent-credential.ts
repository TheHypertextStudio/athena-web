/**
 * `@docket/api` — shared Slack external-agent credential resolution.
 *
 * @remarks
 * Mirrors `linear-agent-credential.ts`: turns an org's connected `slack` integration row and its
 * sealed workspace bot grant (`account.providerId = 'slack'`, `account.accountId = 'bot:<teamId>'`)
 * into a {@link SlackAgentInstall} for outbound Athena publication.
 */
import { account, db, integration } from '@docket/db';
import type { SlackAgentInstall } from '@docket/integrations';
import { and, desc, eq } from 'drizzle-orm';

import { env } from '../env';
import { unsealCredential } from './credentials';

/**
 * Find an org's `slack` integration row, if one exists.
 *
 * @param orgId - Organization owning the Slack installation.
 * @returns The matching integration row, or `null` when Slack is not configured.
 */
export async function findSlackAgentIntegration(
  orgId: string,
): Promise<typeof integration.$inferSelect | null> {
  const [row] = await db
    .select()
    .from(integration)
    .where(and(eq(integration.organizationId, orgId), eq(integration.provider, 'slack')))
    .orderBy(desc(integration.updatedAt))
    .limit(1);
  return row ?? null;
}

/**
 * Resolve a connected Slack integration row into a bot {@link SlackAgentInstall}.
 *
 * @param installed - Integration row returned by {@link findSlackAgentIntegration}.
 * @returns Unsealed Slack bot install credentials, or `null` when disconnected or incomplete.
 */
export async function resolveSlackAgentInstall(
  installed: typeof integration.$inferSelect,
): Promise<SlackAgentInstall | null> {
  if (installed.status !== 'connected') return null;
  const teamId = installed.connection.externalWorkspaceId;
  const botUserId = installed.connection.appActorId ?? installed.externalAccountId;
  if (!teamId || !botUserId) return null;

  const [botAccount] = await db
    .select({ accessToken: account.accessToken })
    .from(account)
    .where(and(eq(account.providerId, 'slack'), eq(account.accountId, `bot:${teamId}`)))
    .orderBy(desc(account.updatedAt))
    .limit(1);
  if (!botAccount?.accessToken) return null;

  return {
    teamId,
    botUserId,
    botToken: unsealCredential(botAccount.accessToken),
    signingSecret: env.SLACK_SIGNING_SECRET ?? '',
  };
}
