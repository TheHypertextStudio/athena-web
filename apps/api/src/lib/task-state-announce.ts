/** `@docket/api` — what a terminal-state change tells the rest of the system. */
import { emitEvent, emitEventStrict } from '../routes/event-emit';
import { enqueueSearchUpsert } from '../search/write-through';
import { deferAfterResponse } from './after-response';
import type { TaskStateMutation } from './task-state';

/** How one state change is announced. */
export interface AnnounceTaskStateInput {
  readonly actorId: string | null;
  readonly enqueueSearch?: boolean;
  readonly occurredAt?: Date;
  readonly dedupeToken?: string;
  readonly strict?: boolean;
  /** Answer the request first, then announce and index. Ignored by strict durable delivery. */
  readonly afterResponse?: boolean;
}

/**
 * Emit the state-change event and queue the search update for one transition.
 *
 * @param input - Who made the change and how to deliver it.
 * @param mutation - The task before and after the change.
 * @throws When delivery is strict, or not deferred, and the event cannot be written.
 */
export async function announceTaskState(
  input: AnnounceTaskStateInput,
  mutation: TaskStateMutation,
): Promise<void> {
  const { before, after } = mutation;
  // Stamped now, so deferring the write never moves when the change is said to have happened.
  const occurredAt = input.occurredAt ?? new Date();
  const announce = async (): Promise<void> => {
    await (input.strict ? emitEventStrict : emitEvent)({
      organizationId: after.organizationId,
      kind: after.completedAt ? 'completed' : 'status_change',
      actorId: input.actorId,
      occurredAt,
      title: after.title,
      subject: { type: 'task', id: after.id, title: after.title },
      detail: { schema: 'docket.state_change', fromState: before.state, toState: after.state },
      ...(input.dedupeToken && { dedupeToken: input.dedupeToken }),
    });
    if (input.enqueueSearch !== false) {
      await enqueueSearchUpsert(after.organizationId, 'task', after.id);
    }
  };
  if (input.afterResponse && !input.strict) deferAfterResponse('task-state-event', announce);
  else await announce();
}
