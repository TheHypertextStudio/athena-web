'use client';

/**
 * `today/use-needs-you-actions` — defer an item, ask someone for context on it, answer the person
 * or agent who asked, or settle work an agent finished.
 *
 * @remarks
 * The row leaves as soon as the person chooses, so both cached reads that draw it are patched
 * together: Today's approvals and the Needs you queue. Patching only one would move an agent
 * review into Approvals until the refetch. A Task row can stand for several items, and an action
 * on the row covers all of them.
 */
import type { HubTodayOut } from '../../lib/contracts/hub';
import { notify } from '@docket/ui/components';
import { useQueryClient } from '@tanstack/react-query';

import { api } from '@/lib/api';
import { optimisticPatch, queryKeys, unwrap, useApiMutation } from '@/lib/query';

import {
  type DecidableItem,
  decidableRef,
  formatDeferTime,
  type NeedsYouItem,
  type NeedsYouQueue,
  type ReplyItem,
  type ReviewItem,
} from './needs-you-items';

/** The Task row an action applies to, with every waiting item it stands for. */
export interface NeedsYouTarget {
  readonly taskId: string;
  readonly items: readonly DecidableItem[];
}

/** Defer every item on a row. */
export interface DeferInput extends NeedsYouTarget {
  /** ISO-8601 instant the row returns. */
  readonly until: string;
}

/** The person or assistant asked for context. */
export interface ContextHelper {
  /** Null for the signed-in person's own Athena. */
  readonly actorId: string | null;
  readonly name: string;
}

/** Ask for context on every item on a row. */
export interface AskInput extends NeedsYouTarget {
  readonly helper: ContextHelper;
  /** Empty when the person added nothing. */
  readonly note: string;
}

/** Answer another person's request, or an agent that had to stop. */
export interface AnswerInput {
  readonly request: ReplyItem;
  readonly text: string;
}

/** Send finished work back with what should change. */
export interface SendBackInput {
  readonly review: ReviewItem;
  readonly changes: string;
}

/** The writes, each reporting success so a dialog knows when to close. */
export interface NeedsYouActions {
  readonly defer: (input: DeferInput) => void;
  readonly ask: (input: AskInput, onDone: () => void) => void;
  readonly answer: (input: AnswerInput) => void;
  readonly accept: (review: ReviewItem) => void;
  readonly sendBack: (input: SendBackInput) => void;
  readonly asking: boolean;
  readonly answering: boolean;
  /** Whether finished work is being accepted or sent back. */
  readonly reviewing: boolean;
}

/** What {@link useNeedsYouActions} needs to know about the page. */
export interface NeedsYouActionsOptions {
  readonly date: string;
  readonly displayTimezone: string;
}

/** Remove rows from both cached reads, returning one rollback for the pair. */
function useRemoveFromToday(date: string) {
  const queryClient = useQueryClient();
  return (gone: readonly NeedsYouItem[], taskId: string | null): { rollback: () => void } => {
    const queue = optimisticPatch<NeedsYouQueue>(
      queryClient,
      queryKeys.hubNeedsYou(),
      (previous) => {
        const items = previous.items.filter((item) => !gone.includes(item));
        return { items, total: previous.total - (previous.items.length - items.length) };
      },
    );
    const today = optimisticPatch<HubTodayOut>(queryClient, queryKeys.today(date), (previous) => ({
      ...previous,
      needsAttention: {
        ...previous.needsAttention,
        approvals: previous.needsAttention.approvals.filter((task) => task.id !== taskId),
      },
    }));
    return {
      rollback: () => {
        queue.rollback();
        today.rollback();
      },
    };
  };
}

/** The cached reads every write here changes. */
function keysFor(date: string) {
  return [queryKeys.hubNeedsYou(), queryKeys.today(date)];
}

/** Offer Undo, which brings a deferred or asked-about row straight back. */
function useUndoNotice(date: string): (title: string, target: NeedsYouTarget) => void {
  const resume = useApiMutation({
    mutationFn: ({ items }: NeedsYouTarget) =>
      Promise.all(
        items.map((item) =>
          unwrap(
            () => api.v1.hub['needs-you'].returns.$post({ json: { item: decidableRef(item) } }),
            'Could not bring that back.',
          ),
        ),
      ),
    invalidateKeys: keysFor(date),
    failureTitle: 'Could not bring that back.',
  });
  return (title, target) => {
    notify({
      title,
      action: {
        label: 'Undo',
        onSelect: () => {
          resume.mutate(target);
        },
      },
      dedupeKey: `needs-you-undo:${target.taskId}`,
    });
  };
}

/** Set a row aside until a time. */
function useDefer({ date, displayTimezone }: NeedsYouActionsOptions) {
  const remove = useRemoveFromToday(date);
  const offerUndo = useUndoNotice(date);
  return useApiMutation({
    mutationFn: ({ items, until }: DeferInput) =>
      Promise.all(
        items.map((item) =>
          unwrap(
            () =>
              api.v1.hub['needs-you'].deferrals.$post({
                json: { item: decidableRef(item), until },
              }),
            'Could not defer that.',
          ),
        ),
      ),
    onMutate: ({ items, taskId }) => remove(items, taskId),
    onError: (_error, _input, context) => context?.rollback(),
    onSuccess: (_data, input) => {
      const time = formatDeferTime({ until: input.until, now: new Date(), displayTimezone });
      offerUndo(`Deferred until ${time}`, input);
    },
    invalidateKeys: keysFor(date),
    failureTitle: 'Could not defer that.',
  });
}

/** The request body that asks one helper about one item. */
function delegateBody(item: DecidableItem, helper: ContextHelper, note: string) {
  const to =
    helper.actorId === null
      ? { kind: 'athena' as const }
      : { kind: 'member' as const, actorId: helper.actorId };
  return { item: decidableRef(item), to, ...(note === '' ? {} : { note }) };
}

/** Ask Athena or a teammate for context. The row leaves once the request is recorded. */
function useAsk(date: string) {
  const remove = useRemoveFromToday(date);
  const offerUndo = useUndoNotice(date);
  return useApiMutation({
    mutationFn: ({ items, helper, note }: AskInput) =>
      Promise.all(
        items.map((item) =>
          unwrap(
            () =>
              api.v1.hub['needs-you'].delegations.$post({ json: delegateBody(item, helper, note) }),
            `Could not ask ${helper.name}.`,
          ),
        ),
      ),
    onSuccess: (_data, input) => {
      remove(input.items, input.taskId);
      offerUndo(`Asked ${input.helper.name} for context`, input);
    },
    invalidateKeys: keysFor(date),
    failureTitle: 'Could not ask for context.',
  });
}

/** Write an answer through the route its item belongs to. */
function sendAnswer({ request, text }: AnswerInput) {
  const routes = api.v1.hub['needs-you'];
  return request.kind === 'blocked'
    ? routes.answers.$post({ json: { claimId: request.claimId, answer: text } })
    : routes.context.$post({ json: { requestId: request.requestId, summary: text } });
}

/** Send the answer a teammate or a stopped agent is waiting for. */
function useAnswer(date: string) {
  const remove = useRemoveFromToday(date);
  return useApiMutation({
    mutationFn: (input: AnswerInput) =>
      unwrap(() => sendAnswer(input), 'Could not send your answer.'),
    onSuccess: (_data, { request }) => {
      remove([request], null);
      notify({
        title: request.kind === 'blocked' ? 'Answer sent' : `Answer sent to ${request.from.name}`,
        tone: 'positive',
      });
    },
    invalidateKeys: keysFor(date),
    failureTitle: 'Could not send your answer.',
  });
}

/** Complete the Task behind finished work. */
function useAccept(date: string) {
  const remove = useRemoveFromToday(date);
  return useApiMutation({
    mutationFn: ({ claimId }: ReviewItem) =>
      unwrap(
        () => api.v1.hub['needs-you'].acceptances.$post({ json: { claimId } }),
        'Could not mark that done.',
      ),
    onSuccess: (_data, review) => {
      remove([review], review.task.id);
      notify({ title: 'Marked done', tone: 'positive' });
    },
    invalidateKeys: keysFor(date),
    failureTitle: 'Could not mark that done.',
  });
}

/** Return finished work to the queue with what should change. */
function useSendBack(date: string) {
  const remove = useRemoveFromToday(date);
  return useApiMutation({
    mutationFn: ({ review, changes }: SendBackInput) =>
      unwrap(
        () =>
          api.v1.hub['needs-you'].answers.$post({
            json: { claimId: review.claimId, answer: changes },
          }),
        'Could not send that back.',
      ),
    onSuccess: (_data, { review }) => {
      remove([review], review.task.id);
      notify({ title: 'Sent back', tone: 'positive' });
    },
    invalidateKeys: keysFor(date),
    failureTitle: 'Could not send that back.',
  });
}

/** Bind the Needs you writes to one day's Today page. */
export function useNeedsYouActions(options: NeedsYouActionsOptions): NeedsYouActions {
  const defer = useDefer(options);
  const ask = useAsk(options.date);
  const answer = useAnswer(options.date);
  const accept = useAccept(options.date);
  const sendBack = useSendBack(options.date);
  return {
    defer: defer.mutate,
    ask: (input, onDone) => {
      ask.mutate(input, { onSuccess: onDone });
    },
    answer: answer.mutate,
    accept: accept.mutate,
    sendBack: sendBack.mutate,
    asking: ask.isPending,
    answering: answer.isPending,
    reviewing: accept.isPending || sendBack.isPending,
  };
}
