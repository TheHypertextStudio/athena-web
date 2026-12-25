/**
 * `@docket/api` — one person asking another for context on something they have to decide.
 *
 * @remarks
 * A request is read from the asker's live queue every time, so it disappears as soon as the item is
 * settled. The person asked sees it only while they are an active member of the item's workspace
 * and can see the Task it is about. Answering gives them no say in the decision itself.
 */
import { actor, db, needsYouHold } from '@docket/db';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import type { z } from 'zod';

import type { HubNeedsYouContextRequest } from '../../contracts/hub-decisions';
import { loadVisibleTasks } from '../../routes/hub-decisions';
import { activeCallerActors } from '../../routes/hub-helpers';
import {
  loadNeedsYouItems,
  needsYouItemKey,
  needsYouTaskId,
  type NeedsYouSourceItem,
} from '../../routes/hub-needs-you-queue';

type ContextRequest = z.input<typeof HubNeedsYouContextRequest>;

/** What an item is about, in words that stand on their own away from its controls. */
export interface NeedsYouSubject {
  readonly title: string;
  readonly detail: string;
}

/** Describe an item for whoever is asked to gather context on it. */
export function describeNeedsYouItem(item: NeedsYouSourceItem): NeedsYouSubject {
  if (item.kind === 'question') {
    const { question } = item;
    return {
      title: question.task.title,
      detail: `${question.question}\n\n${question.actionSummary}`,
    };
  }
  if (item.kind === 'review') {
    return { title: item.task.title, detail: item.summary ?? '' };
  }
  if (item.kind === 'blocked') {
    return {
      title: item.task.title,
      detail: [item.reason, item.summary].filter(Boolean).join('\n\n'),
    };
  }
  // What would happen comes first, then why, the order an approval row uses.
  const [only, ...others] = item.items;
  const actions =
    only && others.length === 0
      ? only.summary
      : item.items.map((action) => `- ${action.summary}`).join('\n');
  return {
    title: item.task?.title ?? item.items[0]?.summary ?? item.agent.name,
    detail: [actions, item.rationale].filter(Boolean).join('\n\n'),
  };
}

/** Unanswered requests addressed to any of these actors. */
async function openRequests(actorIds: readonly string[]) {
  if (actorIds.length === 0) return [];
  return db
    .select()
    .from(needsYouHold)
    .where(and(inArray(needsYouHold.askedActorId, [...actorIds]), isNull(needsYouHold.answeredAt)));
}

/** The asker's own actor in each workspace, keyed by `<user>:<workspace>`. */
async function loadAskers(userIds: readonly string[]) {
  const rows = await db
    .select({
      id: actor.id,
      name: actor.displayName,
      userId: actor.userId,
      organizationId: actor.organizationId,
    })
    .from(actor)
    .where(and(inArray(actor.userId, [...userIds]), eq(actor.kind, 'human')));
  return new Map(rows.map((row) => [`${row.userId ?? ''}:${row.organizationId}`, row]));
}

/** Each asker's live queue, keyed by item. */
async function loadAskerQueues(
  userIds: readonly string[],
): Promise<Map<string, Map<string, NeedsYouSourceItem>>> {
  return new Map(
    await Promise.all(
      userIds.map(async (userId) => {
        const items = await loadNeedsYouItems(userId);
        return [userId, new Map(items.map((item) => [needsYouItemKey(item), item]))] as const;
      }),
    ),
  );
}

/**
 * The context other people are asking this person for.
 *
 * @param userId - The person asked.
 * @returns one request per item still waiting on its owner.
 */
export async function contextRequestItemsFor(userId: string): Promise<ContextRequest[]> {
  const callers = await activeCallerActors(userId);
  const holds = await openRequests(callers.map((caller) => caller.id));
  if (holds.length === 0) return [];
  const ownerIds = [...new Set(holds.map((hold) => hold.ownerUserId))];
  const [queues, askers] = await Promise.all([loadAskerQueues(ownerIds), loadAskers(ownerIds)]);
  const live = holds.flatMap((hold) => {
    const item = queues.get(hold.ownerUserId)?.get(hold.itemKey);
    return item ? [{ hold, item, taskId: needsYouTaskId(item) }] : [];
  });
  const visible = await loadVisibleTasks(live, callers);
  const orgByActor = new Map(callers.map((caller) => [caller.id, caller.organizationId]));
  return live.flatMap(({ hold, item, taskId }) => {
    const organizationId = orgByActor.get(hold.askedActorId ?? '');
    const asker = askers.get(`${hold.ownerUserId}:${organizationId ?? ''}`);
    if (!organizationId || !asker || (taskId && !visible.has(taskId))) return [];
    return [
      {
        kind: 'context_request' as const,
        requestId: hold.id,
        organizationId,
        agent: item.agent,
        from: { actorId: asker.id, name: asker.name },
        requestedAt: hold.updatedAt.toISOString(),
        ...describeNeedsYouItem(item),
        note: hold.note,
        deferCount: 0,
      },
    ];
  });
}
