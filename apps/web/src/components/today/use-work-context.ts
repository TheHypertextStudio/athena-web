'use client';

/** `today/use-work-context` — read and change the context handed to one piece of agent work. */
import type { InferRequestType, InferResponseType } from 'hono/client';

import { api } from '@/lib/api';
import { apiQueryOptions, queryKeys, unwrap, useApiMutation, useApiQuery } from '@/lib/query';

type ContextApi = (typeof api.v1.me)['session-context'];
/** The work context belongs to: an agent session, or a task an outside agent claimed. */
export type ContextTarget = InferRequestType<ContextApi['$get']>['query'];
/** Everything handed to one piece of work. */
export type WorkContext = InferResponseType<ContextApi['$get'], 200>;
/** One note, link or file. */
export type WorkContextItem = WorkContext['items'][number];

/** A pasted web address and nothing else. */
const LINK = /^https?:\/\/\S+$/i;

/** Whether pasted text is one web address, which is kept as a link instead of a note. */
export function isLink(value: string): boolean {
  return LINK.test(value) && URL.canParse(value);
}

/** What {@link useWorkContext} exposes. */
export interface WorkContextState {
  /** The context, or undefined while it loads or when it could not be read. */
  readonly context: WorkContext | undefined;
  readonly failed: boolean;
  readonly retry: () => void;
  readonly adding: boolean;
  /** Add pasted text or a link; `onAdded` runs once it is stored. */
  readonly addText: (value: string, onAdded: () => void) => void;
  readonly addFile: (file: File) => void;
  /** Keep an item as a resource on the task. */
  readonly save: (itemId: string) => void;
  readonly remove: (itemId: string) => void;
}

/**
 * The context of one piece of work, with its changes.
 *
 * @param target - The session or claim.
 */
export function useWorkContext(target: ContextTarget): WorkContextState {
  const queryKey = queryKeys.workContext(target.kind, target.id);
  const query = useApiQuery(
    apiQueryOptions(
      queryKey,
      () => api.v1.me['session-context'].$get({ query: target }),
      'Could not load the context.',
    ),
  );
  const shared = { invalidateKeys: [queryKey], awaitInvalidation: true };
  const addText = useApiMutation({
    ...shared,
    failureTitle: 'Could not add that',
    mutationFn: (value: string) =>
      unwrap(
        () =>
          api.v1.me['session-context'].$post({
            json: {
              target,
              content: isLink(value) ? { kind: 'url', url: value } : { kind: 'text', text: value },
            },
          }),
        'The work may have ended. Close this and check Today.',
      ),
  });
  const addFile = useApiMutation({
    ...shared,
    failureTitle: 'Could not add that file',
    mutationFn: (file: File) =>
      unwrap(
        () => api.v1.me['session-context'].files.$post({ form: { ...target, file } }),
        'Files can be up to 4 MB.',
      ),
  });
  const save = useApiMutation({
    ...shared,
    failureTitle: 'Could not save that',
    mutationFn: (itemId: string) =>
      unwrap(
        () => api.v1.me['session-context'][':itemId'].attachment.$put({ param: { itemId } }),
        'Try again.',
      ),
  });
  const remove = useApiMutation({
    ...shared,
    failureTitle: 'Could not remove that',
    mutationFn: (itemId: string) =>
      unwrap(
        () => api.v1.me['session-context'][':itemId'].$delete({ param: { itemId } }),
        'Try again.',
      ),
  });
  return {
    context: query.data,
    failed: query.isError,
    retry: () => void query.refetch(),
    adding: addText.isPending || addFile.isPending,
    addText: (value, onAdded) => {
      addText.mutate(value, { onSuccess: onAdded });
    },
    addFile: addFile.mutate,
    save: save.mutate,
    remove: remove.mutate,
  };
}
