/**
 * `@docket/api` — Slack per-user relevance (the "which connected users does this message
 * concern" resolver consumed by the event drain).
 *
 * @remarks
 * Slack events arrive per **workspace**, not per user: the shared app's user-token event
 * subscriptions deliver every message any authorizing user can see, and Docket must decide
 * whom each message concerns. The classification (strongest first, mirroring
 * `RELEVANCE_RANK` in `routing.ts`):
 *
 * 1. `mention` — the message text `<@U…>`-mentions the user's connected Slack id.
 * 2. `mention` — the message is a DM / group DM to the user (`channel_type` `im`/`mpim`);
 *    gated by the payload's `authorizations` when present so one user's DM never fans out to
 *    every connected user of the workspace.
 * 3. `participant` — the message replies in a thread the user previously posted in, per the
 *    `thread_participation` memory ({@link recordSlackParticipation}).
 *
 * The observer (`packages/integrations`) stays pure — it emits raw Slack facts (mentioned ids,
 * channel type, thread ts); everything here is the DB-aware half: the Slack-id → Docket-user
 * map from connected integrations, and the thread-participation lookup. The resolved map feeds
 * `RoutableEvent.externalRecipients`, keeping `routing.ts` the single relevance authority.
 */
import { actor, db, integration, threadParticipation } from '@docket/db';
import { asRecord, slackMentionedUserIds, str, type SlackClient } from '@docket/integrations';
import type { StreamRelevance } from '../contracts/stream';
import { and, eq, inArray, sql } from 'drizzle-orm';

/** The Slack facts one normalized message draft carries, as the drain extracts them. */
export interface SlackMessageFacts {
  /** The workspace the message belongs to (`T…`), from the payload's `team_id`. */
  readonly teamId: string;
  /** The conversation the message was posted in. */
  readonly channelId: string;
  /** The Slack conversation type (`im` | `mpim` | `channel` | `group`), when known. */
  readonly channelType: string | null;
  /** The parent thread root ts, or null for a top-level message. */
  readonly threadTs: string | null;
  /** The message's own ts — a top-level message roots a thread under its own ts. */
  readonly ts: string | null;
  /** The author's Slack user id, when known. */
  readonly authorSlackId: string | null;
  /** Slack user ids `<@…>`-mentioned in the text (from the draft's participants). */
  readonly mentionedSlackIds: readonly string[];
  /** The user ids Slack says this delivery was authorized for (`authorizations[].user_id`). */
  readonly authorizedSlackIds: readonly string[];
  /** Opaque `event_context` used to call `apps.event.authorizations.list` in multi-user workspaces. */
  readonly eventContext?: string;
}

/** Optional authoritative authorization lookup options for {@link resolveSlackRecipients}. */
export interface ResolveSlackRecipientsOptions {
  /** Slack client carrying `authorizations:read` to query `apps.event.authorizations.list`. */
  readonly slackClient?: Pick<SlackClient, 'appsEventAuthorizationsList'>;
  /** Explicit `event_context` override when not already present on {@link SlackMessageFacts}. */
  readonly eventContext?: string;
}

/**
 * Extract {@link SlackMessageFacts} from a raw inbound Slack payload (the `event_callback`
 * envelope).
 *
 * @remarks
 * Reads the payload directly rather than the normalized draft's detail: the drain runs against
 * whichever {@link Observer} the environment selected, and the mock observer normalizes to a
 * `generic` detail — routing facts must not depend on that. Mentions are parsed with the same
 * shared {@link slackMentionedUserIds} the real observer uses.
 *
 * @param payload - The raw inbound event payload.
 * @returns the facts, or `null` when the payload doesn't describe a Slack message in a channel.
 */
function extractAuthorizedSlackIds(body: Record<string, unknown>): string[] {
  const authorizations = Array.isArray(body['authorizations']) ? body['authorizations'] : [];
  return authorizations.flatMap((entry) => {
    const id = str(asRecord(entry), 'user_id');
    return id ? [id] : [];
  });
}

export function slackMessageFacts(payload: unknown): SlackMessageFacts | null {
  const body = asRecord(payload);
  const teamId = str(body, 'team_id');
  const ev = asRecord(body?.['event']);
  const channelId = str(ev, 'channel');
  if (!body || !teamId || !ev || !channelId) return null;
  const eventContext = str(body, 'event_context');
  return {
    teamId,
    channelId,
    channelType: str(ev, 'channel_type') ?? null,
    threadTs: str(ev, 'thread_ts') ?? null,
    ts: str(ev, 'ts') ?? null,
    authorSlackId: str(ev, 'user') ?? null,
    mentionedSlackIds: slackMentionedUserIds(str(ev, 'text') ?? ''),
    authorizedSlackIds: extractAuthorizedSlackIds(body),
    ...(eventContext ? { eventContext } : {}),
  };
}

/**
 * The org's connected Slack identities for a workspace: Slack user id → Docket user id.
 *
 * @remarks
 * One entry per user who completed the Slack connect flow (a `connected` integration whose
 * `externalAccountId` is their Slack id), resolved to their Better Auth user via the
 * integration's `createdBy` Actor. The drain caches this per `(org, team)` per sweep.
 */
export async function connectedSlackUsers(
  organizationId: string,
  teamId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({ slackId: integration.externalAccountId, userId: actor.userId })
    .from(integration)
    .innerJoin(actor, eq(actor.id, integration.createdBy))
    .where(
      and(
        eq(integration.organizationId, organizationId),
        eq(integration.provider, 'slack'),
        eq(integration.status, 'connected'),
        sql`${integration.connection}->>'externalWorkspaceId' = ${teamId}`,
      ),
    );
  const map = new Map<string, string>();
  for (const row of rows) {
    if (row.slackId && row.userId) map.set(row.slackId, row.userId);
  }
  return map;
}

/**
 * Remember that a connected user posted in a thread (or started one), so later replies can
 * resolve `participant` relevance. Idempotent per (thread, user); refreshes `lastSeenAt`.
 *
 * @param organizationId - The org the routed inbound event belongs to.
 * @param facts - The message facts; a top-level message registers under its own `ts`.
 */
export async function recordSlackParticipation(
  organizationId: string,
  facts: SlackMessageFacts,
): Promise<void> {
  const rootTs = facts.threadTs ?? facts.ts;
  if (!facts.authorSlackId || !rootTs) return;
  await db
    .insert(threadParticipation)
    .values({
      organizationId,
      provider: 'slack',
      externalWorkspaceId: facts.teamId,
      channelId: facts.channelId,
      threadTs: rootTs,
      externalUserId: facts.authorSlackId,
      lastSeenAt: new Date(),
    })
    .onConflictDoUpdate({
      target: [
        threadParticipation.organizationId,
        threadParticipation.provider,
        threadParticipation.externalWorkspaceId,
        threadParticipation.channelId,
        threadParticipation.threadTs,
        threadParticipation.externalUserId,
      ],
      set: { lastSeenAt: new Date() },
    });
}

const MAX_AUTHORIZATION_PAGES = 10;

async function fetchAuthoritativeDmRecipients(
  slackClient: Pick<SlackClient, 'appsEventAuthorizationsList'>,
  eventContext: string,
): Promise<readonly string[]> {
  const userIds = new Set<string>();
  let cursor: string | undefined;
  try {
    for (let page = 0; page < MAX_AUTHORIZATION_PAGES; page += 1) {
      const response = await slackClient.appsEventAuthorizationsList({
        eventContext,
        ...(cursor ? { cursor } : {}),
      });
      for (const entry of response.authorizations) {
        if (entry.userId) userIds.add(entry.userId);
      }
      cursor = response.responseMetadata?.nextCursor;
      if (!cursor) break;
    }
    return [...userIds];
  } catch {
    // Fail closed: never fan out a DM across users when authoritative lookup fails.
    return [];
  }
}

async function loadThreadParticipantIds(
  organizationId: string,
  facts: SlackMessageFacts,
  nonAuthorIds: readonly string[],
): Promise<ReadonlySet<string>> {
  if (!facts.threadTs || nonAuthorIds.length === 0) return new Set();
  const rows = await db
    .select({ externalUserId: threadParticipation.externalUserId })
    .from(threadParticipation)
    .where(
      and(
        eq(threadParticipation.organizationId, organizationId),
        eq(threadParticipation.provider, 'slack'),
        eq(threadParticipation.externalWorkspaceId, facts.teamId),
        eq(threadParticipation.channelId, facts.channelId),
        eq(threadParticipation.threadTs, facts.threadTs),
        inArray(threadParticipation.externalUserId, [...nonAuthorIds]),
      ),
    );
  return new Set(rows.map((r) => r.externalUserId));
}

async function resolveDmAuthorizedIds(
  isDm: boolean,
  facts: SlackMessageFacts,
  options: ResolveSlackRecipientsOptions,
): Promise<readonly string[] | null> {
  const eventContext = options.eventContext ?? facts.eventContext;
  if (!isDm || !options.slackClient || !eventContext) return null;
  return fetchAuthoritativeDmRecipients(options.slackClient, eventContext);
}

/**
 * Resolve which connected users a Slack message concerns, and why.
 *
 * @param organizationId - The org the (already routed) inbound event belongs to.
 * @param facts - The message facts.
 * @param connected - The workspace's Slack-id → Docket-user map ({@link connectedSlackUsers}).
 * @param options - Optional `apps.event.authorizations.list` client for multi-user DM safety.
 * @returns `userId → reason`, strongest reason per user; empty when the message concerns nobody.
 */
export async function resolveSlackRecipients(
  organizationId: string,
  facts: SlackMessageFacts,
  connected: ReadonlyMap<string, string>,
  options: ResolveSlackRecipientsOptions = {},
): Promise<Map<string, StreamRelevance>> {
  const recipients = new Map<string, StreamRelevance>();
  if (connected.size === 0) return recipients;

  const isDm = facts.channelType === 'im' || facts.channelType === 'mpim';
  const nonAuthorIds = [...connected.keys()].filter((id) => id !== facts.authorSlackId);
  const [dmAuthorizedIds, threadParticipants] = await Promise.all([
    resolveDmAuthorizedIds(isDm, facts, options),
    loadThreadParticipantIds(organizationId, facts, nonAuthorIds),
  ]);

  for (const [slackId, userId] of connected) {
    if (slackId === facts.authorSlackId) continue; // never self-notify
    if (facts.mentionedSlackIds.includes(slackId)) {
      recipients.set(userId, 'mention');
    } else if (isDm && dmConcerns(slackId, facts, nonAuthorIds, dmAuthorizedIds)) {
      recipients.set(userId, 'mention');
    } else if (threadParticipants.has(slackId)) {
      recipients.set(userId, 'participant');
    }
  }
  return recipients;
}

/**
 * Whether a DM/group-DM delivery concerns a given connected user.
 *
 * @remarks
 * An `im` event only reaches Docket because *some* authorizing user is party to the DM, but the
 * payload's `authorizations` array names at most a few of them — so with several connected
 * users in one workspace, fanning to all of them would leak DMs. When `dmAuthorizedIds` is
 * populated from `apps.event.authorizations.list`, it is strictly authoritative (including empty
 * results on API failure, failing closed). Otherwise the user must appear in `authorizations`,
 * or be the only connected non-author.
 */
function dmConcerns(
  slackId: string,
  facts: SlackMessageFacts,
  nonAuthorIds: readonly string[],
  dmAuthorizedIds: readonly string[] | null,
): boolean {
  if (dmAuthorizedIds !== null) return dmAuthorizedIds.includes(slackId);
  if (facts.authorizedSlackIds.length > 0) return facts.authorizedSlackIds.includes(slackId);
  return nonAuthorIds.length === 1 && nonAuthorIds[0] === slackId;
}
