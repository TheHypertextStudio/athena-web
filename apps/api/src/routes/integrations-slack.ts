/**
 * `@docket/api` — Slack OAuth callback, interactive payloads, and slash-command edges.
 *
 * @remarks
 * Mounted outside the typed RPC `AppType` at `/internal/integrations/slack`:
 * - `GET /callback` — completes dual-grant OAuth v2 for workspace bot installs (`xoxb-`) and
 *   optional personal user tiers (`xoxp-`: Presence and Capture). Every token is sealed via
 *   `sealCredential` before writing to Better Auth `account` (`providerId='slack'`). Failures
 *   record application-owned copy only — never raw provider error codes.
 * - `POST /interactions` — verifies Slack's `v0=` HMAC-SHA256 signature over the raw body
 *   (including `application/x-www-form-urlencoded` `payload=`), then delegates to the Wave 2
 *   interaction handler seam.
 * - `POST /commands` — verifies Slack's `v0=` HMAC-SHA256 signature over the raw body and
 *   delegates `/docket` slash commands to the Wave 2 command handler seam.
 */
import { account, db, integration, slackPresenceState } from '@docket/db';
import { and, eq } from 'drizzle-orm';
import { Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';

import { env } from '../env';
import { sealCredential } from '../lib/credentials';
import { webAppOrigin } from '../lib/github-app';
import {
  dispatchSlackCommand,
  dispatchSlackInteraction,
  exchangeSlackCode,
  isSlackMockMode,
  slackSigningConfigured,
  verifySlackConnectState,
  verifySlackRequestSignature,
  type SlackCommandPayload,
  type SlackConnectState,
  type SlackGrantTier,
} from '../lib/slack-app';
import { registerSlackHandlers } from '../services/slack/router';

registerSlackHandlers();

function settingsRedirect(
  orgId: string | null,
  status: 'connected' | 'error',
  tier?: SlackGrantTier,
): string {
  const base = webAppOrigin();
  if (tier === 'user_presence') {
    return `${base}/settings/connections/slack?slack=${status}`;
  }
  if (!orgId) return `${base}/?slack=${status}`;
  return `${base}/orgs/${orgId}/settings/connections/slack?slack=${status}`;
}

function callbackErrorCopy(rawError: string | undefined): string {
  if (rawError === 'access_denied') {
    return 'Slack authorization was canceled before finishing.';
  }
  return 'Slack authorization could not be completed. Try reconnecting from Settings.';
}

function verifyEdgeSignature(
  rawBody: string,
  headers: Readonly<Record<string, string | undefined>>,
): boolean {
  if (isSlackMockMode() && !slackSigningConfigured()) return true;
  if (!env.SLACK_SIGNING_SECRET) return false;
  return verifySlackRequestSignature({
    rawBody,
    headers,
    signingSecret: env.SLACK_SIGNING_SECRET,
  });
}

async function upsertSlackAccountToken(
  userId: string,
  accountId: string,
  token: string,
  scope: string,
): Promise<void> {
  const sealedAccessToken = sealCredential(token);
  const [existing] = await db
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, 'slack'),
        eq(account.accountId, accountId),
      ),
    )
    .limit(1);
  if (existing) {
    await db
      .update(account)
      .set({ accessToken: sealedAccessToken, scope })
      .where(eq(account.id, existing.id));
    return;
  }
  await db.insert(account).values({
    accountId,
    providerId: 'slack',
    userId,
    accessToken: sealedAccessToken,
    scope,
  });
}

function parseInteractionPayload(
  rawBody: string,
  contentType: string,
): Record<string, unknown> | null {
  try {
    const rawJson = contentType.includes('application/x-www-form-urlencoded')
      ? new URLSearchParams(rawBody).get('payload')
      : rawBody;
    if (!rawJson) return null;
    const parsed: unknown = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return null;
    return parsed as Record<string, unknown>;
  } catch {
    return null;
  }
}

function parseCommandPayload(rawBody: string): SlackCommandPayload | null {
  const params = new URLSearchParams(rawBody);
  const command = params.get('command');
  const teamId = params.get('team_id');
  const channelId = params.get('channel_id');
  const userId = params.get('user_id');
  if (!command || !teamId || !channelId || !userId) return null;
  return {
    command,
    text: params.get('text') ?? '',
    teamId,
    channelId,
    channelName: params.get('channel_name') ?? '',
    userId,
    triggerId: params.get('trigger_id') ?? '',
    responseUrl: params.get('response_url') ?? '',
  };
}

async function preserveExistingBotGrant(
  row: typeof integration.$inferSelect,
  teamId: string,
  teamName: string,
): Promise<void> {
  await db
    .update(integration)
    .set({
      connection: {
        ...row.connection,
        externalWorkspaceId: row.connection.externalWorkspaceId ?? teamId,
        account: row.connection.account ?? teamName,
      },
    })
    .where(eq(integration.id, row.id));
}

/** The workspace and member a person's grant names. */
interface SlackMemberGrant {
  readonly teamId: string;
  readonly slackUserId: string;
}

/**
 * Remember which Slack workspace a person linked. Their settings and Focus status are found
 * through this row.
 */
async function recordSlackLink(
  row: typeof integration.$inferSelect,
  userId: string,
  grant: SlackMemberGrant,
): Promise<void> {
  const fields = {
    organizationId: row.organizationId,
    integrationId: row.id,
    slackUserId: grant.slackUserId,
  };
  await db
    .insert(slackPresenceState)
    .values({ userId, teamId: grant.teamId, ...fields })
    .onConflictDoUpdate({
      target: [slackPresenceState.userId, slackPresenceState.teamId],
      set: fields,
    });
}

async function persistSlackGrant(
  row: typeof integration.$inferSelect,
  decoded: SlackConnectState,
  code: string,
): Promise<void> {
  const grant = await exchangeSlackCode(code, decoded.userId, decoded.tier);
  const isBotOnly = decoded.tier === 'bot';

  if (grant.botToken) {
    await upsertSlackAccountToken(
      decoded.userId,
      `bot:${grant.teamId}`,
      grant.botToken,
      grant.botScope ?? grant.scope,
    );
  }

  if (!isBotOnly) {
    await upsertSlackAccountToken(
      decoded.userId,
      grant.slackUserId,
      grant.accessToken,
      grant.scope,
    );
    await recordSlackLink(row, decoded.userId, grant);
  }

  if (!isBotOnly && row.connection.credentialsRef?.startsWith('account:slack:bot:')) {
    await preserveExistingBotGrant(row, grant.teamId, grant.teamName);
    return;
  }

  const credentialsRef = isBotOnly
    ? `account:slack:bot:${grant.teamId}`
    : `account:slack:${grant.slackUserId}`;

  await db
    .update(integration)
    .set({
      status: 'connected',
      lastError: null,
      lastErrorKind: null,
      lastErrorAt: null,
      externalAccountId: isBotOnly ? (grant.botUserId ?? grant.slackUserId) : grant.slackUserId,
      connection: {
        ...row.connection,
        externalWorkspaceId: grant.teamId,
        account: grant.teamName,
        credentialsRef,
        ...(grant.botUserId ? { appActorId: grant.botUserId } : {}),
      },
    })
    .where(eq(integration.id, row.id));
}

/** The Slack OAuth callback, interaction, and slash-command HTTP edge. */
const integrationsSlack = new Hono()
  .get('/callback', async (c) => {
    const code = c.req.query('code');
    const state = c.req.query('state');

    const decoded = state ? verifySlackConnectState(state) : null;
    if (!decoded) return c.redirect(settingsRedirect(null, 'error'));

    const [row] = await db
      .select()
      .from(integration)
      .where(
        and(
          eq(integration.id, decoded.integrationId),
          eq(integration.organizationId, decoded.orgId),
          eq(integration.provider, 'slack'),
        ),
      )
      .limit(1);
    if (!row) return c.redirect(settingsRedirect(decoded.orgId, 'error', decoded.tier));

    if (!code) {
      await db
        .update(integration)
        .set({
          status: 'error',
          lastError: callbackErrorCopy(c.req.query('error')),
          lastErrorKind: 'auth',
          lastErrorAt: new Date(),
        })
        .where(eq(integration.id, row.id));
      return c.redirect(settingsRedirect(decoded.orgId, 'error', decoded.tier));
    }

    try {
      await persistSlackGrant(row, decoded, code);
      return c.redirect(settingsRedirect(decoded.orgId, 'connected', decoded.tier));
    } catch {
      await db
        .update(integration)
        .set({
          status: 'error',
          lastError: callbackErrorCopy(undefined),
          lastErrorKind: 'auth',
          lastErrorAt: new Date(),
        })
        .where(eq(integration.id, row.id));
      return c.redirect(settingsRedirect(decoded.orgId, 'error', decoded.tier));
    }
  })
  .post('/interactions', async (c) => {
    const rawBody = await c.req.text();
    if (!verifyEdgeSignature(rawBody, c.req.header())) {
      return c.json({ error: 'signature verification failed' }, 401);
    }
    const payload = parseInteractionPayload(rawBody, c.req.header('content-type') ?? '');
    if (!payload) return c.json({ error: 'invalid interaction payload' }, 400);
    const result = await dispatchSlackInteraction({
      payload,
      rawBody,
      receivedAt: new Date(),
    });
    const status = (result.status ?? 200) as ContentfulStatusCode;
    return c.json(result.body ?? { ok: true }, status);
  })
  .post('/commands', async (c) => {
    const rawBody = await c.req.text();
    if (!verifyEdgeSignature(rawBody, c.req.header())) {
      return c.json({ error: 'signature verification failed' }, 401);
    }
    const command = parseCommandPayload(rawBody);
    if (!command) return c.json({ error: 'invalid command payload' }, 400);
    const result = await dispatchSlackCommand(command);
    // An empty reply is how Slack is told there is nothing to post, as when a modal opened.
    if (!result.text && !result.blocks) return c.body(null, 200);
    return c.json({
      response_type: result.responseType ?? 'ephemeral',
      text: result.text,
      ...(result.blocks ? { blocks: result.blocks } : {}),
    });
  });

export default integrationsSlack;
