/**
 * `@docket/api` — deferring a Needs you item, or asking someone for context before deciding it.
 *
 * @remarks
 * None of these decide anything. Every action first finds the item in the caller's live queue, so a
 * settled item, or someone else's, is a 404 and leaves nothing behind.
 */
import {
  actor,
  agentSession,
  db,
  genId,
  needsYouHold,
  notification,
  sessionActivity,
} from '@docket/db';
import {
  DEFAULT_DEFERRAL_THRESHOLDS,
  decisionDeferralFriction,
  formatDeferralReason,
  type DeferralReason,
  type DeferralThresholds,
} from '@docket/planning/deferral';
import { and, eq, gte, isNull, ne, sql } from 'drizzle-orm';

import { admitAthenaGeneration } from '../../agent/async-runner';
import { CONTEXT_GATHERING_PREFIX } from '../../agent/context-gathering-policy';
import { markProvenance } from '../../agent/provenance';
import type {
  HubNeedsYouDeferOut,
  HubNeedsYouDelegateIn,
  HubNeedsYouRef,
} from '../../contracts/hub-decisions';
import { ConflictError, NotFoundError, ValidationError } from '../../error';
import { runSession } from '../../routes/agent-session-runner';
import { loadVisibleTasks } from '../../routes/hub-decisions';
import { activeCallerActors } from '../../routes/hub-helpers';
import {
  loadNeedsYouItems,
  needsYouItemKey,
  needsYouRefKey,
  needsYouTaskId,
  type NeedsYouSourceItem,
} from '../../routes/hub-needs-you-queue';
import { acceptHandback, type HandbackReply, replyToHandback } from '../work-queue-handback';
import { contextRequestItemsFor, describeNeedsYouItem } from './requests';

const HOUR_MS = 60 * 60 * 1000;
/** An item returns after this long when Athena has not answered. */
const ATHENA_WAIT_MS = HOUR_MS;
/** An item returns after this long when a person has not answered. */
const MEMBER_WAIT_MS = 24 * HOUR_MS;

/** One delegation, resolved to a live item. */
interface Delegation {
  readonly userId: string;
  readonly item: NeedsYouSourceItem;
  readonly note: string | null;
  readonly now: Date;
}

/** Who a hold waits on, as its columns store it. */
type HoldTarget = Pick<
  typeof needsYouHold.$inferInsert,
  'contextTarget' | 'sessionId' | 'askedActorId'
>;
type Transaction = Parameters<Parameters<typeof db.transaction>[0]>[0];

/** Find an item other than a context request in the caller's queue. */
async function findItem(userId: string, key: string): Promise<NeedsYouSourceItem> {
  const item = (await loadNeedsYouItems(userId)).find((entry) => needsYouItemKey(entry) === key);
  if (!item) throw new NotFoundError('This item is no longer waiting on you');
  return item;
}

/** When a question stops accepting an answer, or null for items without a deadline. */
function deadlineOf(item: NeedsYouSourceItem | null): Date | null {
  return item?.kind === 'question' ? new Date(item.question.expiresAt) : null;
}

/** Reject a time that would hide an item forever or past its deadline. */
function requireReturnTime(until: Date, deadline: Date | null, now: Date): void {
  if (until <= now) throw new ValidationError([{ message: 'Pick a later time', path: ['until'] }]);
  if (deadline && until >= deadline) {
    throw new ValidationError([
      { message: 'Pick a time before this question expires', path: ['until'] },
    ]);
  }
}

/** Optional reason and threshold overrides when deferring a Needs you item. */
export interface DeferNeedsYouOptions {
  readonly reason?: DeferralReason | undefined;
  readonly thresholds?: DeferralThresholds | undefined;
}

/** Set an item aside until a time, tracking deferrals and pushing back when repeated. */
export async function deferNeedsYouItem(
  userId: string,
  ref: HubNeedsYouRef,
  until: Date,
  options: DeferNeedsYouOptions = {},
): Promise<HubNeedsYouDeferOut> {
  const now = new Date();
  const thresholds = options.thresholds ?? DEFAULT_DEFERRAL_THRESHOLDS;
  const itemKey = needsYouRefKey(ref);
  if (ref.kind === 'context_request') await requireContextRequest(userId, ref.requestId);
  const item = ref.kind === 'context_request' ? null : await findItem(userId, itemKey);
  requireReturnTime(until, deadlineOf(item), now);
  const since = new Date(now.getTime() - MEMBER_WAIT_MS);
  const formattedReason = options.reason ? formatDeferralReason(options.reason) : null;
  return db.transaction(async (tx) => {
    const [existing] = await tx
      .select({
        deferCount: needsYouHold.deferCount,
        lastDeferReason: needsYouHold.lastDeferReason,
      })
      .from(needsYouHold)
      .where(and(eq(needsYouHold.ownerUserId, userId), eq(needsYouHold.itemKey, itemKey)))
      .limit(1);
    const [recent] = await tx
      .select({ count: sql<number>`count(*)::int` })
      .from(needsYouHold)
      .where(
        and(
          eq(needsYouHold.ownerUserId, userId),
          ne(needsYouHold.itemKey, itemKey),
          gte(needsYouHold.lastDeferredAt, since),
        ),
      );
    const friction = decisionDeferralFriction(
      {
        itemDeferrals: (existing?.deferCount ?? 0) + 1,
        recentDecisionDeferrals: (recent?.count ?? 0) + 1,
      },
      thresholds,
    );
    if (friction.level === 'reason_required' && !options.reason) {
      throw new ConflictError('This deferral needs a reason', 'defer_reason_required');
    }
    const [saved] = await tx
      .insert(needsYouHold)
      .values({
        ownerUserId: userId,
        itemKey,
        deferredUntil: until,
        deferCount: 1,
        lastDeferredAt: now,
        lastDeferReason: formattedReason,
        updatedAt: now,
      })
      .onConflictDoUpdate({
        target: [needsYouHold.ownerUserId, needsYouHold.itemKey],
        set: {
          deferredUntil: until,
          deferCount: sql`${needsYouHold.deferCount} + 1`,
          lastDeferredAt: now,
          lastDeferReason: formattedReason ?? existing?.lastDeferReason ?? null,
          updatedAt: now,
        },
      })
      .returning({ deferCount: needsYouHold.deferCount });
    const deferCount = saved?.deferCount ?? friction.itemDeferrals;
    return {
      deferCount,
      friction: {
        level: friction.level,
        itemDeferrals: deferCount,
        recentDecisionDeferrals: friction.recentDecisionDeferrals,
      },
    };
  });
}

/**
 * Bring an item back now.
 *
 * @remarks
 * A person who has not answered yet is no longer asked. Athena keeps reading, and what it finds
 * still arrives on the item. Bringing back an item that was never set aside does nothing.
 */
export async function resumeNeedsYouItem(userId: string, ref: HubNeedsYouRef): Promise<void> {
  const mine = and(
    eq(needsYouHold.ownerUserId, userId),
    eq(needsYouHold.itemKey, needsYouRefKey(ref)),
  );
  await db.transaction(async (tx) => {
    await tx
      .delete(needsYouHold)
      .where(and(mine, eq(needsYouHold.contextTarget, 'member'), isNull(needsYouHold.answeredAt)));
    await tx
      .update(needsYouHold)
      .set({ deferredUntil: null, waitUntil: null, updatedAt: new Date() })
      .where(mine);
  });
}

/** When a delegated item returns unanswered: within the wait, and halfway to any deadline. */
function returnTime(item: NeedsYouSourceItem, waitMs: number, now: Date): Date {
  const deadline = deadlineOf(item);
  const wait = deadline ? Math.min(waitMs, (deadline.getTime() - now.getTime()) / 2) : waitMs;
  return new Date(now.getTime() + Math.max(wait, 0));
}

/** Record who an item waits on, refusing while someone is already being waited on. */
async function holdForContext(
  tx: Transaction,
  delegation: Delegation,
  target: HoldTarget,
): Promise<string> {
  const { userId, item, note, now } = delegation;
  const waitMs = target.contextTarget === 'athena' ? ATHENA_WAIT_MS : MEMBER_WAIT_MS;
  const asked = {
    contextTarget: target.contextTarget,
    sessionId: target.sessionId ?? null,
    askedActorId: target.askedActorId ?? null,
    note,
    waitUntil: returnTime(item, waitMs, now),
    deferredUntil: null,
    answer: null,
    answeredAt: null,
    updatedAt: now,
  };
  const [hold] = await tx
    .insert(needsYouHold)
    .values({ ownerUserId: userId, itemKey: needsYouItemKey(item), ...asked })
    .onConflictDoUpdate({
      target: [needsYouHold.ownerUserId, needsYouHold.itemKey],
      set: asked,
      setWhere: sql`${needsYouHold.waitUntil} IS NULL
        OR ${needsYouHold.waitUntil} <= ${now.toISOString()}
        OR ${needsYouHold.answeredAt} IS NOT NULL
        OR EXISTS (
          SELECT 1 FROM ${agentSession}
          WHERE ${agentSession.id} = ${needsYouHold.sessionId}
            AND ${agentSession.status} IN ('completed', 'failed', 'canceled')
        )`,
    })
    .returning({ id: needsYouHold.id });
  if (!hold)
    throw new ConflictError('Someone is already gathering context for this', 'already_gathering');
  return hold.id;
}

/** What Athena is asked to do. Everything an agent wrote is marked as not the person's words. */
function athenaBrief({ item, note }: Delegation): string {
  const { title, detail } = describeNeedsYouItem(item);
  const taskId = needsYouTaskId(item);
  return [
    'I have to decide something and want context first. Read what is relevant in Docket and tell me what I need to know to decide. Do not decide for me and do not change anything.',
    note ? `What I want to know: ${note}` : null,
    'Answer in a few short sentences. Link the records you relied on when they have a web address. If you could not find something that matters, say so.',
    taskId ? `Task id: ${taskId}. Workspace id: ${item.organizationId ?? ''}.` : null,
    markProvenance(`${title}\n\n${detail}`, 'external_agent', item.agent.name),
  ]
    .filter((part) => part !== null)
    .join('\n\n');
}

/** Start a read-only Athena session on the item. */
async function askAthena(delegation: Delegation): Promise<void> {
  const { userId, item } = delegation;
  const callers = await activeCallerActors(userId);
  const session = await db.transaction(async (tx) => {
    const [created] = await tx
      .insert(agentSession)
      .values({
        executorKind: 'athena',
        ownerUserId: userId,
        contextOrganizationId: item.organizationId,
        kind: 'job',
        trigger: 'delegation',
        status: 'pending',
        initiatorId:
          callers.find((caller) => caller.organizationId === item.organizationId)?.id ?? null,
        spawnLabel: 'Gather context for a decision',
        externalRunRef: `${CONTEXT_GATHERING_PREFIX}${genId()}`,
      })
      .returning();
    /* v8 ignore next -- @preserve defensive: insert always returns a row */
    if (!created) throw new Error('session insert returned no row');
    await tx.insert(sessionActivity).values({
      sessionId: created.id,
      type: 'response',
      body: { text: athenaBrief(delegation), author: 'user' },
    });
    await holdForContext(tx, delegation, { contextTarget: 'athena', sessionId: created.id });
    return created;
  });
  await startGathering(session);
}

/**
 * Run the session, putting the item back when Athena could not start.
 *
 * @remarks
 * A run that started and failed is settled on its session, and the item returns saying the context
 * is unavailable, the same as when it fails on the asynchronous runner.
 */
async function startGathering(session: typeof agentSession.$inferSelect): Promise<void> {
  try {
    const admission = await admitAthenaGeneration(session, { runnableStatuses: ['pending'] });
    if (admission.mode === 'sync') {
      await runSession(session.contextOrganizationId ?? '', session.id);
    }
  } catch (error) {
    const [current] = await db
      .select({ status: agentSession.status })
      .from(agentSession)
      .where(eq(agentSession.id, session.id));
    if (current?.status === 'failed') return;
    await db.delete(needsYouHold).where(eq(needsYouHold.sessionId, session.id));
    throw error;
  }
}

/** The person asked, when they are an active member who may see what the item is about. */
async function requireAskable({ userId, item }: Delegation, actorId: string) {
  const [member] = item.organizationId
    ? await db
        .select({ id: actor.id, userId: actor.userId, organizationId: actor.organizationId })
        .from(actor)
        .where(
          and(
            eq(actor.id, actorId),
            eq(actor.organizationId, item.organizationId),
            eq(actor.kind, 'human'),
            eq(actor.status, 'active'),
            isNull(actor.archivedAt),
          ),
        )
    : [];
  if (!member?.userId || member.userId === userId) {
    throw new ValidationError([
      { message: 'Pick someone else in this workspace', path: ['to', 'actorId'] },
    ]);
  }
  const taskId = needsYouTaskId(item);
  if (taskId && !(await loadVisibleTasks([{ taskId }], [member])).has(taskId)) {
    throw new ValidationError([
      { message: 'This person cannot see the task', path: ['to', 'actorId'] },
    ]);
  }
  return { ...member, userId: member.userId };
}

/** Put the request in another person's queue and tell them. */
async function askMember(delegation: Delegation, actorId: string): Promise<void> {
  const member = await requireAskable(delegation, actorId);
  const { title } = describeNeedsYouItem(delegation.item);
  await db.transaction(async (tx) => {
    await holdForContext(tx, delegation, { contextTarget: 'member', askedActorId: member.id });
    await tx.insert(notification).values({
      userId: member.userId,
      organizationId: member.organizationId,
      type: 'mention',
      body: { title: 'You were asked for context', summary: title, url: '/today' },
    });
  });
}

/** Ask Athena or a person for context, and hold the item until they answer. */
export async function delegateNeedsYouItem(
  userId: string,
  { item: ref, to, note }: HubNeedsYouDelegateIn,
): Promise<void> {
  const item = await findItem(userId, needsYouRefKey(ref));
  const delegation: Delegation = { userId, item, note: note ?? null, now: new Date() };
  await (to.kind === 'athena' ? askAthena(delegation) : askMember(delegation, to.actorId));
}

/** Find an open request for this person's context. */
async function requireContextRequest(userId: string, requestId: string) {
  const request = (await contextRequestItemsFor(userId)).find(
    (entry) => entry.requestId === requestId,
  );
  if (!request) throw new NotFoundError('This request is no longer open');
  return request;
}

/** Reply to work an agent handed back, when it is in this person's queue. */
export async function replyToNeedsYouWork(input: HandbackReply): Promise<void> {
  const { userId, claimId } = input;
  const items = await loadNeedsYouItems(userId);
  const waiting = items.some(
    (item) => (item.kind === 'blocked' || item.kind === 'review') && item.claimId === claimId,
  );
  if (!waiting) throw new NotFoundError('This item is no longer waiting on you');
  await replyToHandback(input);
}

/** Accept work an agent submitted for review, when it is in this person's queue. */
export async function acceptNeedsYouReview(userId: string, claimId: string): Promise<void> {
  await findItem(userId, needsYouRefKey({ kind: 'review', claimId }));
  await acceptHandback(userId, claimId);
}

/** Send context back to the person who asked. */
export async function answerContextRequest(
  userId: string,
  requestId: string,
  summary: string,
): Promise<void> {
  const request = await requireContextRequest(userId, requestId);
  await db.transaction(async (tx) => {
    const [answered] = await tx
      .update(needsYouHold)
      .set({ answer: summary, answeredAt: new Date(), updatedAt: new Date() })
      .where(and(eq(needsYouHold.id, requestId), isNull(needsYouHold.answeredAt)))
      .returning({ ownerUserId: needsYouHold.ownerUserId });
    if (!answered) throw new NotFoundError('This request is no longer open');
    await tx.insert(notification).values({
      userId: answered.ownerUserId,
      organizationId: request.organizationId,
      type: 'mention',
      body: { title: 'The context you asked for is here', summary: request.title, url: '/today' },
    });
  });
}
