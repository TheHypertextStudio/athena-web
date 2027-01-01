/**
 * `@docket/api` — the ambient-intelligence ingestion edge (mounted OUTSIDE the RPC `AppType`).
 *
 * @remarks
 * `POST /internal/ingest/{linear,github,notion,slack}` receive provider webhooks and record
 * them in the durable write-ahead inbox ({@link inboundEvent}) — the "persist incoming data as
 * fast as possible" invariant. It is non-RPC (an untyped external edge), so it lives in
 * `server.ts` alongside `/internal/billing` and `/internal/cron`.
 *
 * The Slack edge additionally answers `url_verification` challenges after verifying the `v0=`
 * HMAC signature, drops bot-echo events (`bot_id`, `subtype: 'bot_message'`, or Docket's own bot
 * user id), and flips connected integrations to `status: 'error'` immediately on `tokens_revoked`
 * and `app_uninstalled` lifecycle events while still recording the WAL row.
 */
import { db, inboundEvent, integration } from '@docket/db';
import { RealSlackObserver, type ObserverProvider } from '@docket/integrations';
import { and, eq, sql } from 'drizzle-orm';
import { Hono } from 'hono';
import type { Context } from 'hono';

import { buildObserver } from '../container';
import { env } from '../env';
import { requestNotionMirrorSweep } from '../events/notion-mirror-dispatch';
import {
  SLACK_DISCONNECTED_COPY,
  isSlackBotEcho,
  isSlackMockMode,
  slackSigningConfigured,
  verifySlackRequestSignature,
} from '../lib/slack-app';
import { isSlackEventAnsweredAtOnce } from '../services/slack/inbound-dispatch';
import { processInboundEventById } from './event-sync';
import { wakeNotionMirror } from './notion-mirror-wake';

const SLACK_ROUTER = new RealSlackObserver({ signingSecret: '' });

interface RoutedMatch {
  readonly organizationId: string;
  readonly integrationId: string;
  readonly externalEventId: string;
  readonly appActorId?: string;
}

/** The organization and integration one inbox row is written for; both null when unmatched. */
interface InboxTarget {
  readonly organizationId: string | null;
  readonly integrationId: string | null;
  readonly externalEventId: string;
}

const SLACK_REVOCATION_EVENTS: ReadonlySet<string> = new Set(['tokens_revoked', 'app_uninstalled']);

/** Narrow a routed payload to the record drizzle stores in the `payload` jsonb column. */
function asPayload(value: unknown): Record<string, unknown> {
  return value as Record<string, unknown>;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  return value as Record<string, unknown>;
}

async function resolveIntegrationMatches(
  provider: ObserverProvider,
  externalWorkspaceId: string | undefined,
  externalEventId: string,
): Promise<RoutedMatch[]> {
  if (!externalWorkspaceId) return [];
  const rows = await db
    .select({
      id: integration.id,
      organizationId: integration.organizationId,
      connection: integration.connection,
    })
    .from(integration)
    .where(
      and(
        eq(integration.provider, provider),
        sql`${integration.connection}->>'externalWorkspaceId' = ${externalWorkspaceId}`,
      ),
    );

  if (provider === 'linear' || provider === 'slack') {
    const byOrg = new Map<string, RoutedMatch>();
    for (const row of rows) {
      if (!byOrg.has(row.organizationId)) {
        const appActorId =
          typeof row.connection.appActorId === 'string' ? row.connection.appActorId : undefined;
        byOrg.set(row.organizationId, {
          organizationId: row.organizationId,
          integrationId: row.id,
          externalEventId: `${externalEventId}:${row.organizationId}`,
          ...(appActorId ? { appActorId } : {}),
        });
      }
    }
    return [...byOrg.values()];
  }

  const first = rows[0];
  if (!first) return [];
  return [
    {
      organizationId: first.organizationId,
      integrationId: first.id,
      externalEventId,
    },
  ];
}

/** Whether the delivery carries Slack's signature. Local mock mode with no secret accepts any. */
function isSlackSigned(rawBody: string, headers: Record<string, string>): boolean {
  if (isSlackMockMode() && !slackSigningConfigured()) return true;
  return Boolean(
    env.SLACK_SIGNING_SECRET &&
    verifySlackRequestSignature({ rawBody, headers, signingSecret: env.SLACK_SIGNING_SECRET }),
  );
}

async function ingestSlack(c: Context): Promise<Response> {
  const rawBody = await c.req.text();
  if (!isSlackSigned(rawBody, c.req.header())) {
    return c.json({ error: 'signature verification failed' }, 400);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.json({ error: 'invalid json' }, 400);
  }

  const envelope = asRecord(payload);
  if (envelope?.['type'] === 'url_verification' && typeof envelope['challenge'] === 'string') {
    return c.json({ challenge: envelope['challenge'] });
  }

  if (isSlackBotEcho(payload)) {
    return c.json({ received: true, ignored: 'bot_echo' });
  }

  const routing = SLACK_ROUTER.route(payload);
  if (!routing) return c.json({ error: 'unrecognized payload' }, 400);

  const matches = await resolveIntegrationMatches(
    'slack',
    routing.externalWorkspaceId,
    routing.externalEventId,
  );

  // Suppress echoes from Docket's own bot user id before persisting to the WAL.
  if (matches.some((m) => Boolean(m.appActorId) && isSlackBotEcho(payload, m.appActorId))) {
    return c.json({ received: true, ignored: 'bot_echo' });
  }

  const answerNow = await storeSlackDelivery(
    matches.length > 0
      ? matches
      : [{ organizationId: null, integrationId: null, externalEventId: routing.externalEventId }],
    routing.eventType,
    asPayload(payload),
  );
  if (answerNow && isSlackEventAnsweredAtOnce(routing.eventType)) answerSoon(answerNow);

  return c.json({ received: true, routed: matches.length > 0 });
}

/**
 * Write one inbox row per linked organization, marking those integrations disconnected when Slack
 * says the app was removed.
 *
 * @returns the new row that answers this delivery, or `undefined` when Slack sent it before.
 */
async function storeSlackDelivery(
  targets: readonly InboxTarget[],
  eventType: string,
  payload: Record<string, unknown>,
): Promise<string | undefined> {
  const isRevocation = SLACK_REVOCATION_EVENTS.has(eventType);
  // Sorted so the row answered at once is the same one the drain would answer.
  const ordered = [...targets].sort((a, b) => (a.externalEventId < b.externalEventId ? -1 : 1));
  let answering: string | undefined;
  for (const [index, target] of ordered.entries()) {
    const stored = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(inboundEvent)
        .values({
          organizationId: target.organizationId,
          integrationId: target.integrationId,
          provider: 'slack',
          externalEventId: target.externalEventId,
          eventType,
          payload,
          signatureVerified: true,
        })
        .onConflictDoNothing({
          target: [inboundEvent.provider, inboundEvent.externalEventId],
        })
        .returning({ id: inboundEvent.id });

      if (isRevocation && target.integrationId !== null) {
        await tx
          .update(integration)
          .set({
            status: 'error',
            lastError: SLACK_DISCONNECTED_COPY,
            lastErrorKind: 'auth',
            lastErrorAt: new Date(),
          })
          .where(eq(integration.id, target.integrationId));
      }
      return inserted[0]?.id;
    });
    if (index === 0) answering = stored;
  }
  return answering;
}

/** Process a stored delivery right after Slack is acknowledged, not at the next scheduled drain. */
function answerSoon(inboundEventId: string): void {
  queueMicrotask(() => {
    processInboundEventById(inboundEventId, new Date()).catch((error: unknown) => {
      console.warn('Immediate Slack event processing failed', error);
    });
  });
}

/**
 * Handle one inbound provider webhook: verify → route → map to integration → write-ahead → ACK.
 */
async function ingestWebhook(c: Context, provider: ObserverProvider): Promise<Response> {
  const rawBody = await c.req.text();
  const observer = buildObserver(provider);

  if (!(await observer.verifySignature({ rawBody, headers: c.req.header() }))) {
    return c.json({ error: 'signature verification failed' }, 400);
  }

  let payload: unknown;
  try {
    payload = JSON.parse(rawBody);
  } catch {
    return c.json({ error: 'invalid json' }, 400);
  }

  const routing = observer.route(payload);
  if (!routing) return c.json({ error: 'unrecognized payload' }, 400);

  const matches = await resolveIntegrationMatches(
    provider,
    routing.externalWorkspaceId,
    routing.externalEventId,
  );

  const targets =
    matches.length > 0
      ? matches
      : [{ organizationId: null, integrationId: null, externalEventId: routing.externalEventId }];
  let notionWoke = false;
  for (const target of targets) {
    const woke = await db.transaction(async (tx) => {
      const inserted = await tx
        .insert(inboundEvent)
        .values({
          organizationId: target.organizationId,
          integrationId: target.integrationId,
          provider,
          externalEventId: target.externalEventId,
          eventType: routing.eventType,
          payload: asPayload(payload),
          signatureVerified: true,
        })
        .onConflictDoNothing({
          target: [inboundEvent.provider, inboundEvent.externalEventId],
        })
        .returning({ id: inboundEvent.id });
      if (provider === 'notion' && inserted.length > 0 && target.organizationId !== null) {
        await wakeNotionMirror(
          {
            integrationId: target.integrationId,
            organizationId: target.organizationId,
          },
          tx,
        );
        return true;
      }
      return false;
    });
    notionWoke ||= woke;
  }

  if (notionWoke) requestNotionMirrorSweep();

  return c.json({ received: true, routed: matches.length > 0 });
}

/** The ingestion app: verify → write-ahead → 200, one provider edge per route. */
const ingest = new Hono()
  .post('/linear', (c) => ingestWebhook(c, 'linear'))
  .post('/notion', (c) => ingestWebhook(c, 'notion'))
  .post('/github', (c) => ingestWebhook(c, 'github'))
  .post('/slack', (c) => ingestSlack(c));

export default ingest;
